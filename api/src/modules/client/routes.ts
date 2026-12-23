import { Router, type Response } from "express";
import type { RowDataPacket } from "mysql2";
import { z } from "zod";
import { pool } from "../../db/pool.js";
import { brasiliaTime } from "../../lib/dates.js";
import { findAccountById } from "../accounts/repository.js";
import { getAuthorization } from "../authorizations/service.js";
import { currentUser, requireRole } from "../auth/middleware.js";
import { listAccountServices } from "../catalog/service.js";
import {
  cancelInvoice,
  confirmInvoice,
  createInvoice,
  discardInvoice,
  editInvoice,
  reopenInvoice,
} from "../invoices/commands.js";
import { readInvoicePdf } from "../invoices/files.js";
import { findInvoice, type Invoice } from "../invoices/states.js";
import { processInvoice } from "../invoices/worker.js";
import { limitStatus, listSales, registerSale } from "../sales/service.js";
import { taxpayerProfile } from "../taxpayers/index.js";

export const clientRouter = Router();
clientRouter.use(requireRole("CLIENT"), async (_req, res, next) => {
  if (currentUser(res).account_id === null) {
    res.status(404).json({ error: "no_account", message: "Usuário sem empresa vinculada" });
    return;
  }
  next();
});

const accountIdOf = (res: Response) => currentUser(res).account_id!;
const loadAccount = async (res: Response) => (await findAccountById(accountIdOf(res)))!;

const LIST_COLUMNS = `id, number, status, origin, customer_name, customer_document, service_description, service_id,
  c_trib_nac, amount_cents, DATE_FORMAT(service_date, '%Y-%m-%d') AS service_date, summary_hash, error_code,
  error_message, issued_at, created_at, pdf_path IS NOT NULL AS has_pdf`;

// Nunca devolve XMLs, certificados nem a DPS assinada
const publicInvoice = (i: Invoice) => ({
  id: i.id,
  number: i.number,
  status: i.status,
  origin: i.origin,
  customer_name: i.customer_name,
  customer_document: i.customer_document,
  service_description: i.service_description,
  service_id: i.service_id,
  c_trib_nac: i.c_trib_nac,
  amount_cents: Number(i.amount_cents),
  service_date: i.service_date,
  summary_hash: i.summary_hash,
  sale_id: i.sale_id,
  error_code: i.error_code,
  error_message: i.error_message,
  issued_at: i.issued_at,
  created_at: i.created_at,
  has_pdf: i.pdf_path !== null,
});

// Depois de confirmada, a nota é processada na hora; o worker cobre quedas e novas tentativas
const kick = (invoice: Invoice) => {
  if (invoice.status === "QUEUED") {
    processInvoice(invoice.id).catch((err) => console.error(`erro ao processar a nota ${invoice.id}`, err));
  }
};

clientRouter.get("/summary", async (_req, res) => {
  const account = await loadAccount(res);

  const [totals] = await pool.query<RowDataPacket[]>(
    `SELECT
       COALESCE(SUM(status = 'ISSUED'), 0) AS issued_count,
       COALESCE(SUM(status IN ('QUEUED', 'SENT', 'VERIFYING')), 0) AS processing_count,
       COALESCE(SUM(status = 'REJECTED'), 0) AS failed_count,
       COALESCE(SUM(status = 'AWAITING_CONFIRMATION'), 0) AS awaiting_confirmation_count,
       COALESCE(SUM(CASE WHEN status = 'ISSUED' THEN amount_cents END), 0) AS issued_amount_cents,
       COALESCE(SUM(status = 'ISSUED' AND issued_at >= DATE_FORMAT(NOW(), '%Y-%m-01')), 0) AS month_issued_count,
       COALESCE(SUM(CASE WHEN status = 'ISSUED' AND issued_at >= DATE_FORMAT(NOW(), '%Y-%m-01')
                         THEN amount_cents END), 0) AS month_issued_amount_cents
     FROM invoices WHERE account_id = ?`,
    [account.id],
  );
  const [recent] = await pool.query<RowDataPacket[]>(
    `SELECT ${LIST_COLUMNS} FROM invoices WHERE account_id = ? AND status <> 'DISCARDED' ORDER BY id DESC LIMIT 10`,
    [account.id],
  );

  const t = totals[0]!;
  const authorization = await getAuthorization(account.id);
  res.json({
    account: {
      name: account.name,
      legal_type: account.legal_type,
      document: account.document,
      municipal_registration: account.municipal_registration,
      active: account.active,
      can_issue: taxpayerProfile(account.legal_type).enabled,
    },
    totals: {
      issued_count: Number(t.issued_count),
      processing_count: Number(t.processing_count),
      failed_count: Number(t.failed_count),
      awaiting_confirmation_count: Number(t.awaiting_confirmation_count),
      issued_amount_cents: Number(t.issued_amount_cents),
      month_issued_count: Number(t.month_issued_count),
      month_issued_amount_cents: Number(t.month_issued_amount_cents),
    },
    limit: await limitStatus(account),
    authorization: { status: authorization.status, valid_until: authorization.valid_until },
    recent_invoices: recent.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), has_pdf: Boolean(r.has_pdf) })),
  });
});

clientRouter.get("/limit", async (_req, res) => {
  res.json(await limitStatus(await loadAccount(res)));
});

clientRouter.get("/services", async (_req, res) => {
  res.json(await listAccountServices(accountIdOf(res), brasiliaTime().date));
});

clientRouter.get("/customers", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT id, document, name FROM customers WHERE account_id = ? ORDER BY name LIMIT 500",
    [accountIdOf(res)],
  );
  res.json(rows);
});

const idParam = (value: string | string[] | undefined) => Number(Array.isArray(value) ? value[0] : value);

const documentField = z
  .string()
  .transform((s) => s.replace(/\D/g, ""))
  .pipe(z.string().regex(/^(\d{11}|\d{14})$/, "CPF (11) ou CNPJ (14 dígitos)"));

const invoiceFields = {
  service_id: z.number().int().positive().optional(),
  customer_document: documentField,
  customer_name: z.string().trim().min(2).max(160).optional(),
  amount_cents: z.number().int().positive(),
  service_date: z.string().optional(),
  description: z.string().trim().max(2000).optional(),
  sale_id: z.number().int().positive().optional(),
};

const createSchema = z.object({
  idempotency_key: z.string().min(8).max(100),
  confirm: z.boolean().default(false),
  ...invoiceFields,
});
const editSchema = z.object(invoiceFields).partial();
const confirmSchema = z.object({ summary_hash: z.string().length(16).optional() });
const cancelSchema = z.object({
  reason_code: z.union([z.literal(1), z.literal(2), z.literal(9)]).default(1),
  reason: z.string().trim().min(15, "Descreva o motivo (mín. 15 caracteres)").max(255),
});

const toFields = (b: z.infer<typeof editSchema>) => ({
  serviceId: b.service_id,
  customerDocument: b.customer_document,
  customerName: b.customer_name,
  amountCents: b.amount_cents,
  serviceDate: b.service_date,
  description: b.description,
  saleId: b.sale_id,
});

const invalid = (error: z.ZodError) => ({
  error: "validation_error",
  issues: error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
});

clientRouter.get("/invoices", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${LIST_COLUMNS} FROM invoices WHERE account_id = ? AND status <> 'DISCARDED'${status ? " AND status = ?" : ""}
     ORDER BY id DESC LIMIT 200`,
    status ? [accountIdOf(res), status] : [accountIdOf(res)],
  );
  res.json(rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), has_pdf: Boolean(r.has_pdf) })));
});

clientRouter.post("/invoices", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const { idempotency_key, confirm, ...fields } = parsed.data;
  const { invoice, created } = await createInvoice({
    account: await loadAccount(res),
    idempotencyKey: idempotency_key,
    origin: "PANEL",
    ...toFields(fields),
    customerDocument: fields.customer_document,
    amountCents: fields.amount_cents,
    confirmedBy: confirm ? { userId: currentUser(res).id } : undefined,
  });
  kick(invoice);
  res.status(created ? 201 : 200).json(publicInvoice(invoice));
});

clientRouter.get("/invoices/:id", async (req, res) => {
  const invoice = await findInvoice(idParam(req.params.id), accountIdOf(res));
  if (!invoice) {
    res.sendStatus(404);
    return;
  }
  const [events] = await pool.query<RowDataPacket[]>(
    "SELECT type, from_status, to_status, created_at FROM invoice_events WHERE invoice_id = ? ORDER BY id",
    [invoice.id],
  );
  res.json({ ...publicInvoice(invoice), events });
});

// Corrige os dados de uma nota ainda não enviada; gera um novo resumo para confirmar
clientRouter.patch("/invoices/:id", async (req, res) => {
  const parsed = editSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const invoice = await editInvoice(accountIdOf(res), idParam(req.params.id), toFields(parsed.data));
  res.json(publicInvoice(invoice));
});

clientRouter.post("/invoices/:id/confirm", async (req, res) => {
  const parsed = confirmSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const invoice = await confirmInvoice(accountIdOf(res), idParam(req.params.id), {
    userId: currentUser(res).id,
    summaryHash: parsed.data.summary_hash,
  });
  kick(invoice);
  res.json(publicInvoice(invoice));
});

clientRouter.post("/invoices/:id/discard", async (req, res) => {
  res.json(publicInvoice(await discardInvoice(accountIdOf(res), idParam(req.params.id))));
});

// Nota rejeitada: volta para rascunho com os dados corrigidos
clientRouter.post("/invoices/:id/reopen", async (req, res) => {
  const parsed = editSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const invoice = await reopenInvoice(accountIdOf(res), idParam(req.params.id), toFields(parsed.data));
  res.json(publicInvoice(invoice));
});

clientRouter.post("/invoices/:id/cancel", async (req, res) => {
  const parsed = cancelSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const invoice = await cancelInvoice(accountIdOf(res), idParam(req.params.id), {
    reasonCode: parsed.data.reason_code,
    reason: parsed.data.reason,
  });
  res.json(publicInvoice(invoice));
});

clientRouter.get("/invoices/:id/pdf", async (req, res) => {
  const id = idParam(req.params.id);
  const pdf = Number.isInteger(id) ? await readInvoicePdf(id, accountIdOf(res)) : null;
  if (!pdf) {
    res.sendStatus(404);
    return;
  }
  res.type("application/pdf").send(pdf);
});

const saleSchema = z.object({
  description: z.string().trim().min(2).max(500),
  amount_cents: z.number().int().positive(),
  customer_name: z.string().trim().max(160).optional(),
  sold_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

clientRouter.get("/sales", async (_req, res) => {
  const rows = await listSales(accountIdOf(res));
  res.json(rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) })));
});

clientRouter.post("/sales", async (req, res) => {
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const { id, limit } = await registerSale(await loadAccount(res), {
    description: parsed.data.description,
    amountCents: parsed.data.amount_cents,
    customerName: parsed.data.customer_name,
    soldAt: parsed.data.sold_at,
  });
  res.status(201).json({ id, limit });
});
