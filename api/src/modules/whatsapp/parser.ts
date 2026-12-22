import { z } from "zod";

export interface InvoiceRequest {
  customerName: string;
  customerDocument: string;
  serviceDescription: string;
  amountCents: number;
}

export const HELP_TEMPLATE = [
  "Para emitir uma nota, envie neste formato:",
  "",
  "Tomador: Nome do cliente",
  "Documento: CPF ou CNPJ do cliente",
  "Valor: 150,00",
  "Descrição: Serviço prestado",
].join("\n");

const KEYS: Record<string, "customerName" | "customerDocument" | "amount" | "serviceDescription"> = {
  tomador: "customerName",
  cliente: "customerName",
  nome: "customerName",
  documento: "customerDocument",
  cpf: "customerDocument",
  cnpj: "customerDocument",
  "cpf/cnpj": "customerDocument",
  valor: "amount",
  descricao: "serviceDescription",
  servico: "serviceDescription",
};

const normalizeKey = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

const schema = z.object({
  customerName: z.string().min(2).max(160),
  customerDocument: z.string().regex(/^(\d{11}|\d{14})$/, "CPF deve ter 11 dígitos ou CNPJ 14"),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, "Valor inválido"),
  serviceDescription: z.string().min(3).max(2000),
});

const LABELS: Record<string, string> = {
  customerName: "Tomador",
  customerDocument: "Documento",
  amount: "Valor",
  serviceDescription: "Descrição",
};

export type ParseResult = { ok: true; data: InvoiceRequest } | { ok: false; errors: string[] };

export function parseInvoiceMessage(text: string): ParseResult {
  const raw: Record<string, string> = {};

  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = KEYS[normalizeKey(line.slice(0, idx))];
    if (key) raw[key] = line.slice(idx + 1).trim();
  }

  if (raw.customerDocument) raw.customerDocument = raw.customerDocument.replace(/\D/g, "");
  if (raw.amount) {
    // "1.500,50" -> "1500.50"
    raw.amount = raw.amount.replace(/[R$\s]/g, "").replace(/\./g, "").replace(",", ".");
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => {
        const field = String(i.path[0]);
        return `${LABELS[field] ?? field}: ${raw[field] === undefined ? "campo ausente" : "valor inválido"}`;
      }),
    };
  }

  const { amount, ...rest } = parsed.data;
  return { ok: true, data: { ...rest, amountCents: Math.round(Number(amount) * 100) } };
}
