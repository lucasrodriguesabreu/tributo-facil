import PDFDocument from "pdfkit";
import type { IssueInput, Issuer, NfeProvider, ProviderStatus } from "./provider.js";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Só para desenvolvimento: guarda o resultado em memória e autoriza na hora.
export class MockNfeProvider implements NfeProvider {
  private results = new Map<string, ProviderStatus>();

  async submit(ref: string, input: IssueInput): Promise<ProviderStatus> {
    const number = String(Date.now()).slice(-8);
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

    doc.fontSize(18).text("NOTA FISCAL (AMBIENTE DE TESTE - SEM VALOR FISCAL)", { align: "center" });
    doc.moveDown().fontSize(12);
    doc.text(`Número: ${number}`);
    doc.text(`Emitente: ${input.issuer.name} (${input.issuer.legalType}) - ${input.issuer.document}`);
    doc.text(`Tomador: ${input.customerName} - ${input.customerDocument}`);
    doc.moveDown().text(`Serviço: ${input.serviceDescription}`);
    doc.moveDown().text(`Valor: ${brl(input.amountCents)}`);
    doc.end();

    const result: ProviderStatus = { state: "issued", number, pdf: await done };
    this.results.set(ref, result);
    return result;
  }

  async status(ref: string, _issuer: Issuer): Promise<ProviderStatus> {
    return this.results.get(ref) ?? { state: "failed", message: "mock: referência desconhecida" };
  }
}
