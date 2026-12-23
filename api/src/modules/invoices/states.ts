import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";

export const INVOICE_STATUSES = [
  "DRAFT",
  "AWAITING_CONFIRMATION",
  "QUEUED",
  "SENT",
  "VERIFYING",
  "ISSUED",
  "REJECTED",
  "CANCELED",
  "REPLACED",
  "DISCARDED",
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

// Estados em que a nota ainda está sendo processada pelo sistema ou pela Sefin
export const IN_PROGRESS: InvoiceStatus[] = ["QUEUED", "SENT", "VERIFYING"];

const TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = {
  DRAFT: ["AWAITING_CONFIRMATION", "DISCARDED"],
  AWAITING_CONFIRMATION: ["QUEUED", "DRAFT", "DISCARDED"],
  QUEUED: ["SENT", "REJECTED"],
  SENT: ["ISSUED", "REJECTED", "VERIFYING", "QUEUED"],
  VERIFYING: ["ISSUED", "REJECTED", "QUEUED"],
  REJECTED: ["DRAFT", "DISCARDED"],
  ISSUED: ["CANCELED", "REPLACED"],
  CANCELED: [],
  REPLACED: [],
  DISCARDED: [],
};

// Colunas que uma transição pode alterar; os nomes nunca vêm de entrada externa
const PATCHABLE = new Set([
  "summary_hash",
  "confirmed_by_user_id",
  "confirmed_at",
  "dps_number",
  "dps_id",
  "dps_xml",
  "environment",
  "signer",
  "access_key",
  "nfse_xml",
  "number",
  "attempts",
  "next_attempt_at",
  "locked_until",
  "delay_notified_at",
  "error_code",
  "error_message",
  "issued_at",
  "canceled_at",
  "cancel_reason",
]);

export type Patch = Record<string, string | number | Date | null | { raw: string }>;

export interface InvoiceEvent {
  type: string;
  detail?: unknown;
}

export async function recordEvent(
  invoiceId: number,
  event: InvoiceEvent,
  fromStatus: InvoiceStatus | null = null,
  toStatus: InvoiceStatus | null = null,
) {
  const detail = event.detail === undefined ? null : typeof event.detail === "string" ? event.detail : JSON.stringify(event.detail);
  await pool.query(
    "INSERT INTO invoice_events (invoice_id, type, from_status, to_status, detail) VALUES (?, ?, ?, ?, ?)",
    [invoiceId, event.type, fromStatus, toStatus, detail],
  );
}

// Troca de estado atômica: só acontece se a nota ainda estiver em um dos estados `from`.
// Retorna false quando outra execução já mudou a nota (evita processamento duplicado).
export async function transition(
  invoiceId: number,
  from: InvoiceStatus | InvoiceStatus[],
  to: InvoiceStatus,
  patch: Patch,
  event: InvoiceEvent,
): Promise<boolean> {
  const sources = Array.isArray(from) ? from : [from];
  for (const source of sources) {
    if (!TRANSITIONS[source].includes(to)) throw new Error(`Transição inválida de nota: ${source} -> ${to}`);
  }

  const sets = ["status = ?"];
  const values: unknown[] = [to];
  for (const [column, value] of Object.entries(patch)) {
    if (!PATCHABLE.has(column)) throw new Error(`Coluna não alterável por transição: ${column}`);
    if (value !== null && typeof value === "object" && "raw" in value) {
      sets.push(`${column} = ${value.raw}`);
    } else {
      sets.push(`${column} = ?`);
      values.push(value);
    }
  }

  const [res] = await pool.query<ResultSetHeader>(
    `UPDATE invoices SET ${sets.join(", ")} WHERE id = ? AND status IN (${sources.map(() => "?").join(", ")})`,
    [...values, invoiceId, ...sources],
  );
  if (res.affectedRows === 0) return false;

  // Quando há mais de um estado de origem, o evento registra o destino; a origem exata vem do evento anterior
  await recordEvent(invoiceId, event, sources.length === 1 ? sources[0]! : null, to);
  return true;
}

export interface Invoice extends RowDataPacket {
  id: number;
  account_id: number;
  idempotency_key: string | null;
  origin: "WHATSAPP" | "PANEL" | "API";
  service_id: number | null;
  customer_id: number | null;
  sale_id: number | null;
  customer_name: string;
  customer_document: string;
  service_description: string;
  c_trib_nac: string | null;
  nbs: string | null;
  amount_cents: number;
  service_date: string | null;
  status: InvoiceStatus;
  summary_hash: string | null;
  confirmed_by_user_id: number | null;
  dps_number: number | null;
  dps_id: string | null;
  dps_xml: string | null;
  environment: string | null;
  signer: "PLATFORM" | "ACCOUNT" | null;
  access_key: string | null;
  nfse_xml: string | null;
  number: string | null;
  pdf_path: string | null;
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  issued_at: Date | null;
  created_at: Date;
  confirmed_at: Date | null;
  delay_notified_at: Date | null;
}

export async function findInvoice(id: number, accountId?: number) {
  const [rows] = await pool.query<Invoice[]>(
    `SELECT *, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date FROM invoices WHERE id = ?${accountId === undefined ? "" : " AND account_id = ?"}`,
    accountId === undefined ? [id] : [id, accountId],
  );
  return rows[0] ?? null;
}
