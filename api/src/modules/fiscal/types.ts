import type { Certificate } from "./certificates.js";
import type { LegalType } from "../taxpayers/index.js";

export interface Issuer {
  accountId: number;
  name: string;
  document: string;
  legalType: LegalType;
  municipalRegistration: string | null;
  municipalityCode: string;
}

export interface IbsCbsParams {
  finNFSe: string;
  indFinal: string;
  cIndOp: string;
  indDest?: string;
  CST: string;
  cClassTrib: string;
}

export interface DpsInput {
  issuer: Issuer;
  nDps: number;
  customerName: string;
  customerDocument: string;
  cTribNac: string;
  nbs: string | null;
  serviceDescription: string;
  amountCents: number;
  // AAAA-MM-DD, data de competência
  serviceDate: string;
  // Grupo CBS/IBS (obrigatório a partir de 01/01/2027); null quando a regra vigente não exige
  ibsCbs: IbsCbsParams | null;
}

export interface PreparedDps {
  dpsId: string;
  xml: string;
}

export interface AuthorizedNfse {
  accessKey: string;
  number: string;
  xml: string;
}

export type EmitResult =
  | ({ state: "authorized" } & AuthorizedNfse)
  | { state: "rejected"; code: string; message: string; authorizationProblem: boolean }
  // Sem resposta confiável: a nota pode ter sido gerada, então é preciso consultar antes de reenviar
  | { state: "unknown"; reason: string };

export type LookupResult =
  | ({ state: "found" } & AuthorizedNfse)
  | { state: "not_found" }
  | { state: "error"; message: string };

export interface CancelInput {
  issuer: Issuer;
  accessKey: string;
  reasonCode: 1 | 2 | 9;
  reason: string;
}

export type CancelResult =
  | { state: "canceled" }
  | { state: "rejected"; code: string; message: string }
  | { state: "unknown"; reason: string };

export interface ReplaceInput {
  dps: DpsInput;
  replacedAccessKey: string;
  reasonCode: 1 | 2 | 3 | 4 | 5 | 9;
}

export interface EmissorFiscal {
  readonly environment: string;
  // false quando o emissor não assina nada (mock); evita exigir certificado em desenvolvimento
  readonly usesCertificates: boolean;
  // Monta e assina a DPS. O resultado é gravado antes do envio, para o reenvio ser sempre idempotente.
  prepararDps(input: DpsInput, cert: Certificate): PreparedDps;
  emitir(dps: PreparedDps, cert: Certificate): Promise<EmitResult>;
  // Diz se a DPS já virou nota (HEAD/GET /dps/{id}); só reenvie quando devolver not_found
  consultar(dpsId: string, cert: Certificate): Promise<LookupResult>;
  cancelar(input: CancelInput, cert: Certificate): Promise<CancelResult>;
  substituir(input: ReplaceInput, cert: Certificate): Promise<EmitResult>;
  baixarPdf(accessKey: string, cert: Certificate): Promise<Buffer>;
}
