import { gunzipSync, gzipSync } from "node:zlib";
import { Agent, fetch } from "undici";
import { env } from "../../config/env.js";
import { loadCertificate, type Certificate } from "./certificate.js";
import { buildDpsXml, dpsId, signDpsXml } from "./dps.js";
import type { IssueInput, Issuer, NfeProvider, ProviderStatus } from "./provider.js";

const ENVIRONMENTS = {
  producao_restrita: {
    sefin: "https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional",
    adn: "https://adn.producaorestrita.nfse.gov.br",
    tpAmb: 2,
  },
  producao: {
    sefin: "https://sefin.nfse.gov.br/SefinNacional",
    adn: "https://adn.nfse.gov.br",
    tpAmb: 1,
  },
} as const;

interface ApiError {
  codigo?: string;
  Codigo?: string;
  descricao?: string;
  Descricao?: string;
}

interface ApiBody {
  chaveAcesso?: string;
  nfseXmlGZipB64?: string;
  erro?: ApiError[];
  erros?: ApiError[];
}

// Emissão direta na Sefin Nacional (NFS-e Nacional): DPS assinada com o A1 do cliente, via mTLS.
export class NfseNacionalProvider implements NfeProvider {
  private cfg = ENVIRONMENTS[env.NFSE_ENV];

  async submit(ref: string, input: IssueInput): Promise<ProviderStatus> {
    const cert = await loadCertificate(input.issuer.accountId);
    const { xml, id } = buildDpsXml(input, nDpsFromRef(ref), this.cfg.tpAmb);
    const signed = signDpsXml(xml, id, cert);

    let res;
    try {
      res = await this.call(cert, `${this.cfg.sefin}/nfse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dpsXmlGZipB64: gzipSync(signed).toString("base64") }),
      });
    } catch (err) {
      // Sem resposta: a nota pode ter sido autorizada, então status() confirma depois
      console.error("falha de rede ao enviar DPS", err);
      return { state: "processing" };
    }

    const body = res.body;
    if (res.status === 200 || res.status === 201) return this.fromNfse(cert, body);
    if (res.status >= 500) return { state: "processing" };
    return { state: "failed", message: describeErrors(body) || `Sefin Nacional HTTP ${res.status}` };
  }

  async status(ref: string, issuer: Issuer): Promise<ProviderStatus> {
    const cert = await loadCertificate(issuer.accountId);
    const idDps = dpsId(issuer, nDpsFromRef(ref));

    const dps = await this.call(cert, `${this.cfg.sefin}/dps/${idDps}`, { method: "GET" });
    if (dps.status === 404) return { state: "processing" };
    if (dps.status !== 200 || !dps.body.chaveAcesso) {
      throw new Error(`Sefin Nacional HTTP ${dps.status} ao consultar a DPS`);
    }

    const nfse = await this.call(cert, `${this.cfg.sefin}/nfse/${dps.body.chaveAcesso}`, { method: "GET" });
    if (nfse.status !== 200) throw new Error(`Sefin Nacional HTTP ${nfse.status} ao consultar a NFS-e`);
    return this.fromNfse(cert, nfse.body);
  }

  private async fromNfse(cert: Certificate, body: ApiBody): Promise<ProviderStatus> {
    if (!body.chaveAcesso || !body.nfseXmlGZipB64) {
      throw new Error("Resposta da Sefin Nacional sem chave de acesso ou XML da NFS-e");
    }
    const nfseXml = gunzipSync(Buffer.from(body.nfseXmlGZipB64, "base64")).toString("utf8");
    const number = /<nNFSe>(\d+)<\/nNFSe>/.exec(nfseXml)?.[1];
    if (!number) throw new Error("XML da NFS-e sem número (nNFSe)");

    const pdf = await this.call(cert, `${this.cfg.adn}/danfse/${body.chaveAcesso}`, { method: "GET" }, true);
    if (pdf.status !== 200) throw new Error(`ADN HTTP ${pdf.status} ao baixar o DANFSe`);
    return { state: "issued", number, pdf: pdf.raw };
  }

  private async call(cert: Certificate, url: string, init: { method: string; headers?: Record<string, string>; body?: string }, binary = false) {
    const agent = new Agent({ connect: { key: cert.keyPem, cert: cert.certPem } });
    try {
      const res = await fetch(url, { ...init, dispatcher: agent, signal: AbortSignal.timeout(30_000) });
      const raw = Buffer.from(await res.arrayBuffer());
      let body: ApiBody = {};
      if (!binary) {
        try {
          body = JSON.parse(raw.toString("utf8")) as ApiBody;
        } catch {
          // corpo não-JSON
        }
      }
      return { status: res.status, body, raw };
    } finally {
      await agent.close();
    }
  }
}

// ref tem o formato "tf-<id da nota>"; o id vira o número da DPS
const nDpsFromRef = (ref: string) => Number(ref.replace(/\D/g, ""));

function describeErrors(body: ApiBody) {
  return [...(body.erros ?? []), ...(body.erro ?? [])]
    .map((e) => `${e.codigo ?? e.Codigo ?? ""} ${e.descricao ?? e.Descricao ?? ""}`.trim())
    .join("; ");
}
