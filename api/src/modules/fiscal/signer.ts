import { emissor } from "./emissor.js";
import { loadCertificate, loadPlatformCertificate, noCertificate, type Certificate } from "./certificates.js";
import { getAuthorization, usableAuthorization } from "../authorizations/service.js";

export type SignerKind = "PLATFORM" | "ACCOUNT";

export interface Signer {
  kind: SignerKind;
  cert: Certificate;
}

export class SignerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignerUnavailableError";
  }
}

const AUTHORIZATION_HINT: Record<string, string> = {
  NOT_REQUESTED: "O cliente ainda não autorizou a plataforma na Receita.",
  AWAITING_CLIENT: "Aguardando o cliente conceder a autorização no Portal de Serviços da Receita.",
  AWAITING_CONFIRMATION: "A autorização do cliente ainda precisa ser confirmada em “Recebidas”.",
  EXPIRED: "A autorização do cliente na Receita venceu ou não foi encontrada.",
  CANCELED: "A autorização do cliente na Receita foi cancelada.",
  ACTIVE: "A autorização do cliente na Receita está fora da validade.",
};

// Quem assina a DPS: o certificado da plataforma (com a autorização do cliente) ou, como plano B,
// o certificado A1 do próprio cliente.
export async function resolveSigner(accountId: number): Promise<Signer> {
  if (!emissor.usesCertificates) return { kind: "PLATFORM", cert: noCertificate() };

  const auth = await getAuthorization(accountId);
  if (usableAuthorization(auth)) {
    const platform = await loadPlatformCertificate();
    if (platform) return { kind: "PLATFORM", cert: platform };
  }

  try {
    return { kind: "ACCOUNT", cert: await loadCertificate(accountId) };
  } catch {
    const reason = usableAuthorization(auth)
      ? "O certificado da plataforma não está configurado."
      : (AUTHORIZATION_HINT[auth.status] ?? AUTHORIZATION_HINT.NOT_REQUESTED!);
    throw new SignerUnavailableError(`${reason} O cliente também não tem certificado A1 cadastrado.`);
  }
}

// Reabre o mesmo certificado que assinou a DPS (consulta e cancelamento)
export async function signerFor(accountId: number, kind: SignerKind | null): Promise<Signer> {
  if (!emissor.usesCertificates) return { kind: "PLATFORM", cert: noCertificate() };
  if (kind === "ACCOUNT") return { kind, cert: await loadCertificate(accountId) };
  if (kind === "PLATFORM") {
    const cert = await loadPlatformCertificate();
    if (!cert) throw new SignerUnavailableError("O certificado da plataforma não está configurado.");
    return { kind, cert };
  }
  return resolveSigner(accountId);
}
