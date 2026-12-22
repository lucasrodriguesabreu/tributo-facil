import { env } from "../../config/env.js";
import { MockNfeProvider } from "./mock.js";
import { NfseNacionalProvider } from "./nfseNacional.js";

export interface Issuer {
  accountId: number;
  name: string;
  document: string;
  legalType: "CPF" | "MEI" | "ME";
  municipalRegistration: string | null;
  municipalityCode: string | null;
  serviceCode: string | null;
}

export interface IssueInput {
  issuer: Issuer;
  customerName: string;
  customerDocument: string;
  serviceDescription: string;
  amountCents: number;
}

export type ProviderStatus =
  | { state: "processing" }
  | { state: "issued"; number: string; pdf: Buffer }
  | { state: "failed"; message: string };

export interface NfeProvider {
  // Pode devolver o resultado final na hora; "processing" faz o serviço consultar status() depois.
  submit(ref: string, input: IssueInput): Promise<ProviderStatus>;
  status(ref: string, issuer: Issuer): Promise<ProviderStatus>;
}

export function createNfeProvider(): NfeProvider {
  switch (env.NFE_PROVIDER) {
    case "mock":
      return new MockNfeProvider();
    case "nfse_nacional":
      return new NfseNacionalProvider();
  }
}
