import PDFDocument from "pdfkit";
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

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

interface Stored extends AuthorizedNfse {
  canceled: boolean;
  input: DpsInput;
}

// Só para desenvolvimento: mantém tudo em memória e autoriza na hora, sem certificado.
// Marcadores na descrição do serviço simulam falhas:
//   [mock:lost]   a nota é gerada, mas a resposta se perde (testa consulta antes do reenvio)
//   [mock:reject] a Sefin rejeita a DPS
export class MockEmissor implements EmissorFiscal {
  readonly environment = "mock";
  readonly usesCertificates = false;

  private byDpsId = new Map<string, Stored>();
  private byKey = new Map<string, Stored>();
  private inputs = new Map<string, DpsInput>();

  prepararDps(input: DpsInput): PreparedDps {
    const dpsId = `MOCK${input.issuer.document}${String(input.nDps).padStart(10, "0")}`;
    this.inputs.set(dpsId, input);
    return { dpsId, xml: `<DPS mock="true" id="${dpsId}" />` };
  }

  async emitir(dps: PreparedDps): Promise<EmitResult> {
    const input = this.inputs.get(dps.dpsId);
    if (!input) return { state: "unknown", reason: "mock: DPS desconhecida (servidor reiniciado?)" };
    if (input.serviceDescription.includes("[mock:reject]")) {
      return { state: "rejected", code: "MOCK", message: "mock: rejeição simulada", authorizationProblem: false };
    }

    const existing = this.byDpsId.get(dps.dpsId);
    const stored = existing ?? this.store(dps.dpsId, input);
    if (input.serviceDescription.includes("[mock:lost]") && !existing) {
      return { state: "unknown", reason: "mock: resposta perdida" };
    }
    return { state: "authorized", accessKey: stored.accessKey, number: stored.number, xml: stored.xml };
  }

  async consultar(dpsId: string): Promise<LookupResult> {
    const stored = this.byDpsId.get(dpsId);
    return stored
      ? { state: "found", accessKey: stored.accessKey, number: stored.number, xml: stored.xml }
      : { state: "not_found" };
  }

  async cancelar(input: CancelInput): Promise<CancelResult> {
    const stored = this.byKey.get(input.accessKey);
    if (!stored) return { state: "rejected", code: "MOCK", message: "mock: nota desconhecida" };
    stored.canceled = true;
    return { state: "canceled" };
  }

  async substituir(): Promise<EmitResult> {
    throw new Error("mock: substituição não implementada");
  }

  async baixarPdf(accessKey: string): Promise<Buffer> {
    const stored = this.byKey.get(accessKey);
    if (!stored) throw new Error("mock: nota desconhecida");
    const { input } = stored;

    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

    doc.fontSize(18).text("NFS-e (AMBIENTE DE TESTE - SEM VALOR FISCAL)", { align: "center" });
    doc.moveDown().fontSize(12);
    doc.text(`Número: ${stored.number}`);
    doc.text(`Chave de acesso: ${stored.accessKey}`);
    doc.text(`Prestador: ${input.issuer.name} (${input.issuer.legalType}) - ${input.issuer.document}`);
    doc.text(`Tomador: ${input.customerName} - ${input.customerDocument}`);
    doc.text(`Competência: ${input.serviceDate}`);
    doc.moveDown().text(`Serviço (${input.cTribNac}): ${input.serviceDescription}`);
    doc.moveDown().text(`Valor: ${brl(input.amountCents)}`);
    doc.end();
    return done;
  }

  private store(dpsId: string, input: DpsInput) {
    const number = String(this.byDpsId.size + 1);
    const accessKey = `MOCK${String(Date.now())}${String(this.byDpsId.size + 1).padStart(6, "0")}`;
    const stored: Stored = { accessKey, number, xml: `<NFSe mock="true" nNFSe="${number}" />`, canceled: false, input };
    this.byDpsId.set(dpsId, stored);
    this.byKey.set(accessKey, stored);
    return stored;
  }
}
