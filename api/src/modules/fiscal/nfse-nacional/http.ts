import { Agent, fetch } from "undici";
import { env } from "../../../config/env.js";
import type { Certificate } from "../certificates.js";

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

// Os endereços podem ser sobrescritos por variável de ambiente (confirmar na Fase 0 do plano)
export const nfseConfig = {
  environment: env.NFSE_ENV,
  tpAmb: ENVIRONMENTS[env.NFSE_ENV].tpAmb as 1 | 2,
  sefin: env.NFSE_SEFIN_URL ?? ENVIRONMENTS[env.NFSE_ENV].sefin,
  adn: env.NFSE_ADN_URL ?? ENVIRONMENTS[env.NFSE_ENV].adn,
};

export interface HttpResult {
  status: number;
  json: Record<string, any>;
  raw: Buffer;
}

export class NetworkError extends Error {}

// mTLS com o certificado que assina a DPS. Falhas de rede viram NetworkError (resultado desconhecido).
export async function mtlsRequest(
  cert: Certificate,
  url: string,
  init: { method: "GET" | "POST" | "HEAD"; body?: unknown },
): Promise<HttpResult> {
  const agent = new Agent({ connect: { key: cert.keyPem, cert: cert.certPem } });
  try {
    const res = await fetch(url, {
      method: init.method,
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
      body: init.body ? JSON.stringify(init.body) : undefined,
      dispatcher: agent,
      signal: AbortSignal.timeout(30_000),
    });
    const raw = Buffer.from(await res.arrayBuffer());
    let json: Record<string, any> = {};
    try {
      json = JSON.parse(raw.toString("utf8")) as Record<string, any>;
    } catch {
      // corpo vazio ou não-JSON (HEAD, PDF)
    }
    return { status: res.status, json, raw };
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : String(err));
  } finally {
    await agent.close();
  }
}
