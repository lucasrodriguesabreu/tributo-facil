export interface InvoiceRequest {
  customerName?: string;
  customerDocument: string;
  amountCents: number;
  // Nome popular do serviço do catálogo do cliente
  serviceName?: string;
  serviceDescription?: string;
  // AAAA-MM-DD
  serviceDate?: string;
  saleId?: number;
}

export interface SaleRequest {
  description: string;
  amountCents: number;
}

export const HELP_TEMPLATE = [
  "Para emitir uma nota, envie neste formato:",
  "",
  "Tomador: Nome do cliente",
  "Documento: CPF ou CNPJ do cliente",
  "Valor: 150,00",
  "Serviço: Nome do serviço (opcional se você tem só um)",
  "Descrição: Detalhes do serviço (opcional)",
  "Data: 22/12/2026 (opcional, padrão hoje)",
  "",
  "Se o cliente já foi atendido antes, basta o Documento e o Valor.",
  "",
  "Para registrar uma venda sem nota: venda unha da Carla 45",
  "Para ver seu limite do ano: limite",
].join("\n");

type Field = "customerName" | "customerDocument" | "amount" | "serviceName" | "serviceDescription" | "date" | "reference";

const KEYS: Record<string, Field> = {
  tomador: "customerName",
  cliente: "customerName",
  nome: "customerName",
  documento: "customerDocument",
  cpf: "customerDocument",
  cnpj: "customerDocument",
  "cpf/cnpj": "customerDocument",
  valor: "amount",
  servico: "serviceName",
  descricao: "serviceDescription",
  detalhes: "serviceDescription",
  data: "date",
  referencia: "reference",
};

const LABELS: Record<Field, string> = {
  customerName: "Tomador",
  customerDocument: "Documento",
  amount: "Valor",
  serviceName: "Serviço",
  serviceDescription: "Descrição",
  date: "Data",
  reference: "Referência",
};

export const normalizeText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

// "1.500,50" -> 150050; "45" -> 4500; "45.50" -> 4550
export function parseAmountToCents(input: string): number | null {
  const cleaned = input.replace(/R\$|\s/gi, "");
  let normalized: string;
  if (cleaned.includes(",")) normalized = cleaned.replace(/\./g, "").replace(",", ".");
  else if (/^\d+\.\d{1,2}$/.test(cleaned)) normalized = cleaned;
  else normalized = cleaned.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number(normalized) * 100);
  return cents > 0 ? cents : null;
}

// "22/12/2026" ou "2026-12-22" -> "2026-12-22"
function parseDate(input: string): string | null {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(input);
  if (br) return `${br[3]}-${br[2]!.padStart(2, "0")}-${br[1]!.padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(input) ? input : null;
}

export type ParseResult = { ok: true; data: InvoiceRequest } | { ok: false; errors: string[] };

export function parseInvoiceMessage(text: string): ParseResult {
  const raw: Partial<Record<Field, string>> = {};
  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = KEYS[normalizeText(line.slice(0, idx))];
    const value = line.slice(idx + 1).trim();
    if (key && value) raw[key] = value;
  }

  const errors: string[] = [];
  const bad = (field: Field, reason = "valor inválido") => errors.push(`${LABELS[field]}: ${reason}`);

  const customerDocument = raw.customerDocument?.replace(/\D/g, "");
  if (!customerDocument) bad("customerDocument", "campo ausente");
  else if (!/^(\d{11}|\d{14})$/.test(customerDocument)) bad("customerDocument", "CPF deve ter 11 dígitos ou CNPJ 14");

  let amountCents: number | null = null;
  if (!raw.amount) bad("amount", "campo ausente");
  else if ((amountCents = parseAmountToCents(raw.amount)) === null) bad("amount");

  let serviceDate: string | undefined;
  if (raw.date) {
    serviceDate = parseDate(raw.date) ?? undefined;
    if (!serviceDate) bad("date", "use o formato 22/12/2026");
  }

  let saleId: number | undefined;
  if (raw.reference) {
    const match = /^V?(\d+)$/i.exec(raw.reference);
    if (match) saleId = Number(match[1]);
    else bad("reference");
  }

  if (raw.customerName && (raw.customerName.length < 2 || raw.customerName.length > 160)) bad("customerName");
  if (raw.serviceDescription && (raw.serviceDescription.length < 3 || raw.serviceDescription.length > 2000)) bad("serviceDescription");

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      customerName: raw.customerName,
      customerDocument: customerDocument!,
      amountCents: amountCents!,
      serviceName: raw.serviceName,
      serviceDescription: raw.serviceDescription,
      serviceDate,
      saleId,
    },
  };
}

// "venda unha da Carla 45,50"
export function parseSaleMessage(text: string): SaleRequest | null {
  const match = /^\s*venda\s+(.+?)\s+(?:R\$\s*)?(\d[\d.,]*)\s*$/i.exec(text);
  if (!match) return null;
  const amountCents = parseAmountToCents(match[2]!);
  const description = match[1]!.trim();
  return amountCents && description.length >= 2 ? { description: description.slice(0, 500), amountCents } : null;
}
