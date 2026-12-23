import { gunzipSync, gzipSync } from "node:zlib";
import type { Certificate } from "../certificates.js";
import type {
  AuthorizedNfse,
  CancelInput,
  CancelResult,
  DpsInput,
  EmissorFiscal,
  EmitResult,
  LookupResult,
  PreparedDps,
} from "../types.js";
import { prepareDps } from "./dps.js";
import { translateErrors, type SefinErrorBody } from "./errors.js";
import { buildCancelEvent } from "./events.js";
import { mtlsRequest, NetworkError, nfseConfig, type HttpResult } from "./http.js";

const gzipB64 = (xml: string) => gzipSync(xml).toString("base64");

// Respostas em que a Sefin pode ou não ter processado o pedido; nunca tratar como rejeição
const isTransient = (status: number) => status >= 500 || [401, 403, 408, 409, 425, 429].includes(status);

function parseNfse(json: Record<string, any>): AuthorizedNfse | null {
  const accessKey = json.chaveAcesso as string | undefined;
  const encoded = json.nfseXmlGZipB64 as string | undefined;
  if (!accessKey || !encoded) return null;
  const xml = gunzipSync(Buffer.from(encoded, "base64")).toString("utf8");
  const number = /<nNFSe>(\d+)<\/nNFSe>/.exec(xml)?.[1];
  return number ? { accessKey, number, xml } : null;
}

// Emissão direta na Sefin Nacional (NFS-e Nacional): DPS assinada, enviada por mTLS.
export class NfseNacionalEmissor implements EmissorFiscal {
  readonly environment = nfseConfig.environment;
  readonly usesCertificates = true;

  prepararDps(input: DpsInput, cert: Certificate): PreparedDps {
    return prepareDps(input, nfseConfig.tpAmb, cert);
  }

  async emitir(dps: PreparedDps, cert: Certificate): Promise<EmitResult> {
    let res: HttpResult;
    try {
      res = await mtlsRequest(cert, `${nfseConfig.sefin}/nfse`, {
        method: "POST",
        body: { dpsXmlGZipB64: gzipB64(dps.xml) },
      });
    } catch (err) {
      return { state: "unknown", reason: err instanceof NetworkError ? err.message : String(err) };
    }

    if (res.status === 200 || res.status === 201) {
      const nfse = parseNfse(res.json);
      return nfse
        ? { state: "authorized", ...nfse }
        : { state: "unknown", reason: "Resposta da Sefin Nacional sem chave de acesso ou XML da NFS-e" };
    }
    if (isTransient(res.status)) return { state: "unknown", reason: `Sefin Nacional HTTP ${res.status}` };

    const translated = translateErrors(res.json as SefinErrorBody);
    return {
      state: "rejected",
      code: translated?.code ?? `http_${res.status}`,
      message: translated?.message ?? `Sefin Nacional HTTP ${res.status}`,
      authorizationProblem: translated?.authorizationProblem ?? false,
    };
  }

  // HEAD /dps/{id} diz se o pedido já virou nota; GET /dps/{id} devolve a chave de acesso
  async consultar(dpsId: string, cert: Certificate): Promise<LookupResult> {
    try {
      const head = await mtlsRequest(cert, `${nfseConfig.sefin}/dps/${dpsId}`, { method: "HEAD" });
      if (head.status === 404) return { state: "not_found" };
      if (head.status !== 200) return { state: "error", message: `Sefin Nacional HTTP ${head.status} ao consultar a DPS` };

      const dps = await mtlsRequest(cert, `${nfseConfig.sefin}/dps/${dpsId}`, { method: "GET" });
      const accessKey = dps.json.chaveAcesso as string | undefined;
      if (dps.status !== 200 || !accessKey) {
        return { state: "error", message: `Sefin Nacional HTTP ${dps.status} ao recuperar a chave da DPS` };
      }

      const nfse = await mtlsRequest(cert, `${nfseConfig.sefin}/nfse/${accessKey}`, { method: "GET" });
      const parsed = nfse.status === 200 ? parseNfse({ chaveAcesso: accessKey, ...nfse.json }) : null;
      return parsed
        ? { state: "found", ...parsed }
        : { state: "error", message: `Sefin Nacional HTTP ${nfse.status} ao consultar a NFS-e` };
    } catch (err) {
      return { state: "error", message: err instanceof Error ? err.message : String(err) };
    }
  }

  async cancelar(input: CancelInput, cert: Certificate): Promise<CancelResult> {
    const xml = buildCancelEvent(input, nfseConfig.tpAmb, cert);
    let res: HttpResult;
    try {
      res = await mtlsRequest(cert, `${nfseConfig.sefin}/nfse/${input.accessKey}/eventos`, {
        method: "POST",
        body: { pedidoRegistroEventoXmlGZipB64: gzipB64(xml) },
      });
    } catch (err) {
      return { state: "unknown", reason: err instanceof Error ? err.message : String(err) };
    }

    if (res.status === 200 || res.status === 201) return { state: "canceled" };
    if (isTransient(res.status)) return { state: "unknown", reason: `Sefin Nacional HTTP ${res.status}` };

    const translated = translateErrors(res.json as SefinErrorBody);
    return {
      state: "rejected",
      code: translated?.code ?? `http_${res.status}`,
      message: translated?.message ?? `Sefin Nacional HTTP ${res.status}`,
    };
  }

  async substituir(): Promise<EmitResult> {
    throw new Error("Substituição de NFS-e ainda não implementada; cancele e emita uma nova nota");
  }

  async baixarPdf(accessKey: string, cert: Certificate): Promise<Buffer> {
    const res = await mtlsRequest(cert, `${nfseConfig.adn}/danfse/${accessKey}`, { method: "GET" });
    if (res.status !== 200) throw new Error(`ADN HTTP ${res.status} ao baixar o DANFSe`);
    return res.raw;
  }
}
