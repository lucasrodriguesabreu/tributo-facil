import { createHash } from "node:crypto";
import type { ResultSetHeader } from "mysql2";
import { pool } from "../../db/pool.js";
import { brasiliaTime, isIsoDate } from "../../lib/dates.js";
import { isValidDocument } from "../../lib/documents.js";
import { DomainError } from "../../lib/errors.js";
import { findAccountById, issuerOf, type Account } from "../accounts/repository.js";
import { resolveService } from "../catalog/service.js";
import { emissor } from "../fiscal/emissor.js";
import { ibsCbsRule } from "../fiscal/rules.js";
import { signerFor } from "../fiscal/signer.js";
import type { IbsCbsParams } from "../fiscal/types.js";
import { findSale, releaseSaleForInvoice } from "../sales/service.js";
import { taxpayerProfile } from "../taxpayers/index.js";
import { findInvoice, recordEvent, transition, type Invoice } from "./states.js";

const MAX_AMOUNT_CENTS = 9_999_999_999;

export interface InvoiceFields {
  serviceId?: number;
  customerDocument: string;
  customerName?: string;
  amountCents: number;
  serviceDate?: string;
  description?: string;
  saleId?: number;
}

export interface CreateInvoiceCommand extends InvoiceFields {
  account: Account;
  // Mesma chave devolve a mesma nota: protege contra duplo clique e reentrega de webhook
  idempotencyKey: string;
  origin: "WHATSAPP" | "PANEL" | "API";
  // Quando presente, a criação já confirma o resumo (o formulário do painel é a própria confirmação)
  confirmedBy?: { userId: number | null };
}

interface ValidatedInvoice {
  serviceId: number | null;
  customerId: number;
  customerName: string;
  customerDocument: string;
  cTribNac: string;
  nbs: string | null;
  description: string;
  amountCents: number;
  serviceDate: string;
  saleId: number | null;
}

// A confirmação vale só para esta versão do resumo; qualquer mudança gera outro hash
export const summaryHash = (i: {
  cTribNac: string;
  nbs: string | null;
  customerDocument: string;
  customerName: string;
  amountCents: number;
  serviceDate: string;
  description: string;
}) =>
  createHash("sha256")
    .update(JSON.stringify([i.cTribNac, i.nbs, i.customerDocument, i.customerName, i.amountCents, i.serviceDate, i.description]))
    .digest("hex")
    .slice(0, 16);

const rowHash = (inv: Invoice) =>
  summaryHash({
    cTribNac: inv.c_trib_nac ?? "",
    nbs: inv.nbs,
    customerDocument: inv.customer_document,
    customerName: inv.customer_name,
    amountCents: Number(inv.amount_cents),
    serviceDate: inv.service_date ?? "",
    description: inv.service_description,
  });

export function assertCanIssue(account: Account) {
  if (!account.active) throw new DomainError("account_inactive", "Cadastro inativo");
  const profile = taxpayerProfile(account.legal_type);
  if (!profile.enabled) throw new DomainError("taxpayer_not_supported", profile.disabledReason ?? "Modalidade não habilitada");

  const missing = profile.missingData({
    name: account.name,
    document: account.document,
    municipalityCode: account.municipality_code,
  });
  if (missing.length > 0) {
    throw new DomainError("account_incomplete", `Cadastro incompleto: ${missing.join("; ")}`);
  }
}

// CBS/IBS por data de vigência; bloqueia em vez de enviar uma nota com o grupo vazio ou errado
export async function resolveIbsCbs(date: string): Promise<IbsCbsParams | null> {
  const rule = await ibsCbsRule(date);
  if (!rule?.required) return null;
  if (!rule.params) {
    throw new DomainError(
      "ibscbs_not_configured",
      "Os campos de CBS/IBS exigidos a partir de 2027 ainda não foram configurados. Nossa equipe precisa validar os valores com o contador.",
      503,
    );
  }
  return rule.params;
}

async function validate(account: Account, fields: InvoiceFields): Promise<ValidatedInvoice> {
  assertCanIssue(account);
  const today = brasiliaTime().date;

  const serviceDate = fields.serviceDate ?? today;
  if (!isIsoDate(serviceDate)) throw new DomainError("invalid_date", "Data do serviço inválida");
  if (serviceDate > today) throw new DomainError("invalid_date", "A data do serviço não pode ser futura");

  if (!Number.isInteger(fields.amountCents) || fields.amountCents <= 0 || fields.amountCents > MAX_AMOUNT_CENTS) {
    throw new DomainError("invalid_amount", "Valor inválido");
  }

  const document = fields.customerDocument.replace(/\D/g, "");
  if (!isValidDocument(document)) throw new DomainError("invalid_customer_document", "CPF ou CNPJ do tomador inválido");
  if (document === account.document) throw new DomainError("invalid_customer_document", "O tomador não pode ser o próprio prestador");

  const service = await resolveService(account, fields.serviceId, serviceDate);
  const description = (fields.description?.trim() || service.defaultDescription || service.name || "").slice(0, 2000);
  if (description.length < 3) throw new DomainError("description_required", "Informe a descrição do serviço");

  await resolveIbsCbs(today);

  let saleId: number | null = null;
  if (fields.saleId !== undefined) {
    const sale = await findSale(account.id, fields.saleId);
    if (!sale || sale.invoice_id) throw new DomainError("sale_not_available", "Venda não encontrada ou já vinculada a uma nota");
    saleId = fields.saleId;
  }

  const customer = await upsertCustomer(account.id, document, fields.customerName?.trim());
  return {
    serviceId: service.id,
    customerId: customer.id,
    customerName: customer.name,
    customerDocument: document,
    cTribNac: service.cTribNac,
    nbs: service.nbs,
    description,
    amountCents: fields.amountCents,
    serviceDate,
    saleId,
  };
}

async function upsertCustomer(accountId: number, document: string, name: string | undefined) {
  const [rows] = await pool.query<any[]>("SELECT id, name FROM customers WHERE account_id = ? AND document = ?", [
    accountId,
    document,
  ]);
  const existing = rows[0] as { id: number; name: string } | undefined;
  if (!name && !existing) throw new DomainError("customer_name_required", "Informe o nome do tomador");
  if (existing && (!name || name === existing.name)) return existing;

  if (existing) {
    await pool.query("UPDATE customers SET name = ? WHERE id = ?", [name, existing.id]);
    return { id: existing.id, name: name! };
  }
  const [ins] = await pool.query<ResultSetHeader>("INSERT INTO customers (account_id, document, name) VALUES (?, ?, ?)", [
    accountId,
    document,
    name,
  ]);
  return { id: ins.insertId, name: name! };
}

const hashOf = (v: ValidatedInvoice) =>
  summaryHash({
    cTribNac: v.cTribNac,
    nbs: v.nbs,
    customerDocument: v.customerDocument,
    customerName: v.customerName,
    amountCents: v.amountCents,
    serviceDate: v.serviceDate,
    description: v.description,
  });

const isDuplicateKey = (err: unknown) => (err as { code?: string }).code === "ER_DUP_ENTRY";

async function findByKey(accountId: number, key: string) {
  const [rows] = await pool.query<Invoice[]>("SELECT id FROM invoices WHERE account_id = ? AND idempotency_key = ?", [
    accountId,
    key,
  ]);
  return rows[0] ? findInvoice(rows[0].id, accountId) : null;
}

export async function createInvoice(cmd: CreateInvoiceCommand): Promise<{ invoice: Invoice; created: boolean }> {
  const previous = await findByKey(cmd.account.id, cmd.idempotencyKey);
  if (previous) return { invoice: previous, created: false };

  const v = await validate(cmd.account, cmd);
  let invoiceId: number;
  try {
    const [ins] = await pool.query<ResultSetHeader>(
      `INSERT INTO invoices (account_id, idempotency_key, origin, service_id, customer_id, sale_id, customer_name,
         customer_document, service_description, c_trib_nac, nbs, amount_cents, service_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT')`,
      [
        cmd.account.id,
        cmd.idempotencyKey,
        cmd.origin,
        v.serviceId,
        v.customerId,
        v.saleId,
        v.customerName,
        v.customerDocument,
        v.description,
        v.cTribNac,
        v.nbs,
        v.amountCents,
        v.serviceDate,
      ],
    );
    invoiceId = ins.insertId;
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    const existing = await findByKey(cmd.account.id, cmd.idempotencyKey);
    if (existing) return { invoice: existing, created: false };
    throw err;
  }

  await recordEvent(invoiceId, { type: "created", detail: { origin: cmd.origin } }, null, "DRAFT");
  await transition(invoiceId, "DRAFT", "AWAITING_CONFIRMATION", { summary_hash: hashOf(v) }, { type: "summary_ready" });

  if (cmd.confirmedBy) {
    return { invoice: await confirmInvoice(cmd.account.id, invoiceId, { userId: cmd.confirmedBy.userId }), created: true };
  }
  return { invoice: (await findInvoice(invoiceId))!, created: true };
}

async function loadOwned(accountId: number, invoiceId: number) {
  const invoice = await findInvoice(invoiceId, accountId);
  if (!invoice) throw new DomainError("not_found", "Nota não encontrada", 404);
  return invoice;
}

export async function confirmInvoice(
  accountId: number,
  invoiceId: number,
  by: { userId: number | null; summaryHash?: string },
): Promise<Invoice> {
  const invoice = await loadOwned(accountId, invoiceId);
  // Segundo toque no botão ou reenvio da requisição: a confirmação já foi registrada
  if (["QUEUED", "SENT", "VERIFYING", "ISSUED"].includes(invoice.status)) return invoice;
  if (invoice.status !== "AWAITING_CONFIRMATION") {
    throw new DomainError("invalid_state", "Esta nota não está aguardando confirmação", 409);
  }
  if (by.summaryHash && by.summaryHash !== rowHash(invoice)) {
    throw new DomainError("summary_changed", "O resumo da nota mudou. Confira os dados e confirme de novo.", 409);
  }

  const account = (await findAccountById(accountId))!;
  assertCanIssue(account);
  await resolveIbsCbs(brasiliaTime().date);

  await transition(
    invoiceId,
    "AWAITING_CONFIRMATION",
    "QUEUED",
    { confirmed_by_user_id: by.userId, confirmed_at: { raw: "NOW()" }, next_attempt_at: { raw: "NOW()" } },
    { type: "confirmed", detail: { by_user_id: by.userId } },
  );
  return (await findInvoice(invoiceId))!;
}

export async function editInvoice(accountId: number, invoiceId: number, fields: Partial<InvoiceFields>): Promise<Invoice> {
  const invoice = await loadOwned(accountId, invoiceId);
  if (invoice.status !== "DRAFT" && invoice.status !== "AWAITING_CONFIRMATION") {
    throw new DomainError("invalid_state", "Só é possível corrigir notas ainda não enviadas", 409);
  }
  const account = (await findAccountById(accountId))!;
  return reviseInvoice(account, invoice, fields);
}

// Rejeitada: o cliente corrige o dado e confirma de novo; a DPS rejeitada é descartada e a próxima ganha novo número
export async function reopenInvoice(accountId: number, invoiceId: number, fields: Partial<InvoiceFields> = {}): Promise<Invoice> {
  const invoice = await loadOwned(accountId, invoiceId);
  const reopened = await transition(
    invoiceId,
    "REJECTED",
    "DRAFT",
    {
      dps_number: null,
      dps_id: null,
      dps_xml: null,
      environment: null,
      signer: null,
      attempts: 0,
      next_attempt_at: null,
      locked_until: null,
      delay_notified_at: null,
      error_code: null,
      error_message: null,
    },
    { type: "reopened", detail: { previous_dps_id: invoice.dps_id, previous_error: invoice.error_code } },
  );
  if (!reopened) throw new DomainError("invalid_state", "Só é possível corrigir notas rejeitadas", 409);

  const account = (await findAccountById(accountId))!;
  return reviseInvoice(account, (await findInvoice(invoiceId))!, fields);
}

async function reviseInvoice(account: Account, invoice: Invoice, fields: Partial<InvoiceFields>): Promise<Invoice> {
  const v = await validate(account, {
    serviceId: fields.serviceId ?? invoice.service_id ?? undefined,
    customerDocument: fields.customerDocument ?? invoice.customer_document,
    customerName: fields.customerName ?? invoice.customer_name,
    amountCents: fields.amountCents ?? Number(invoice.amount_cents),
    serviceDate: fields.serviceDate ?? invoice.service_date ?? undefined,
    description: fields.description ?? invoice.service_description,
    saleId: fields.saleId ?? invoice.sale_id ?? undefined,
  });

  const [upd] = await pool.query<ResultSetHeader>(
    `UPDATE invoices SET service_id = ?, customer_id = ?, sale_id = ?, customer_name = ?, customer_document = ?,
       service_description = ?, c_trib_nac = ?, nbs = ?, amount_cents = ?, service_date = ?, summary_hash = ?
     WHERE id = ? AND status IN ('DRAFT', 'AWAITING_CONFIRMATION')`,
    [
      v.serviceId,
      v.customerId,
      v.saleId,
      v.customerName,
      v.customerDocument,
      v.description,
      v.cTribNac,
      v.nbs,
      v.amountCents,
      v.serviceDate,
      hashOf(v),
      invoice.id,
    ],
  );
  if (upd.affectedRows === 0) throw new DomainError("invalid_state", "A nota mudou de estado; tente novamente", 409);

  await recordEvent(invoice.id, { type: "edited" }, invoice.status, "AWAITING_CONFIRMATION");
  if ((await findInvoice(invoice.id))!.status === "DRAFT") {
    await transition(invoice.id, "DRAFT", "AWAITING_CONFIRMATION", {}, { type: "summary_ready" });
  }
  return (await findInvoice(invoice.id))!;
}

export async function discardInvoice(accountId: number, invoiceId: number): Promise<Invoice> {
  const invoice = await loadOwned(accountId, invoiceId);
  if (invoice.status === "DISCARDED") return invoice;
  const ok = await transition(
    invoiceId,
    ["DRAFT", "AWAITING_CONFIRMATION", "REJECTED"],
    "DISCARDED",
    {},
    { type: "discarded" },
  );
  if (!ok) throw new DomainError("invalid_state", "Esta nota não pode mais ser descartada", 409);
  return (await findInvoice(invoiceId))!;
}

export interface CancelCommand {
  reasonCode: 1 | 2 | 9;
  reason: string;
}

export async function cancelInvoice(accountId: number, invoiceId: number, cmd: CancelCommand): Promise<Invoice> {
  const invoice = await loadOwned(accountId, invoiceId);
  if (invoice.status === "CANCELED") return invoice;
  if (invoice.status !== "ISSUED" || !invoice.access_key) {
    throw new DomainError("invalid_state", "Só é possível cancelar notas emitidas", 409);
  }

  const account = (await findAccountById(accountId))!;
  const signer = await signerFor(accountId, invoice.signer).catch((err: Error) => {
    throw new DomainError("signer_unavailable", err.message, 503);
  });
  const result = await emissor.cancelar(
    { issuer: issuerOf(account), accessKey: invoice.access_key, reasonCode: cmd.reasonCode, reason: cmd.reason },
    signer.cert,
  );

  if (result.state === "rejected") {
    await recordEvent(invoiceId, { type: "cancel_rejected", detail: { code: result.code, message: result.message } });
    throw new DomainError("cancel_rejected", result.message);
  }
  if (result.state === "unknown") {
    await recordEvent(invoiceId, { type: "cancel_unknown", detail: result.reason });
    throw new DomainError("cancel_unavailable", "Sem resposta da Sefin Nacional. Tente novamente em instantes.", 502);
  }

  await transition(
    invoiceId,
    "ISSUED",
    "CANCELED",
    { canceled_at: { raw: "NOW()" }, cancel_reason: cmd.reason.slice(0, 255) },
    { type: "canceled", detail: { reason_code: cmd.reasonCode, reason: cmd.reason } },
  );
  await releaseSaleForInvoice(invoice);
  return (await findInvoice(invoiceId))!;
}
