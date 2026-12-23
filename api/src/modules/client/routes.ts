import { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { currentUser, requireRole } from "../auth/middleware.js";
import { readInvoicePdf } from "../invoices/service.js";

export const clientRouter = Router();
clientRouter.use(requireRole("CLIENT"), async (_req, res, next) => {
  if (currentUser(res).account_id === null) {
    res.status(404).json({ error: "no_account", message: "Usuário sem empresa vinculada" });
    return;
  }
  next();
});

const INVOICE_COLUMNS = `id, number, status, customer_name, customer_document, service_description,
  amount_cents, error_message, issued_at, created_at`;

clientRouter.get("/summary", async (_req, res) => {
  const accountId = currentUser(res).account_id;

  const [accounts] = await pool.query<RowDataPacket[]>(
    "SELECT name, legal_type, document, municipal_registration, active FROM accounts WHERE id = ?",
    [accountId],
  );
  const [totals] = await pool.query<RowDataPacket[]>(
    `SELECT
       COALESCE(SUM(status = 'ISSUED'), 0) AS issued_count,
       COALESCE(SUM(status = 'PROCESSING'), 0) AS processing_count,
       COALESCE(SUM(status = 'FAILED'), 0) AS failed_count,
       COALESCE(SUM(CASE WHEN status = 'ISSUED' THEN amount_cents END), 0) AS issued_amount_cents,
       COALESCE(SUM(status = 'ISSUED' AND issued_at >= DATE_FORMAT(NOW(), '%Y-%m-01')), 0) AS month_issued_count,
       COALESCE(SUM(CASE WHEN status = 'ISSUED' AND issued_at >= DATE_FORMAT(NOW(), '%Y-%m-01')
                         THEN amount_cents END), 0) AS month_issued_amount_cents
     FROM invoices WHERE account_id = ?`,
    [accountId],
  );
  const [recent] = await pool.query<RowDataPacket[]>(
    `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE account_id = ? ORDER BY id DESC LIMIT 10`,
    [accountId],
  );

  const t = totals[0]!;
  res.json({
    account: accounts[0] ?? null,
    totals: {
      issued_count: Number(t.issued_count),
      processing_count: Number(t.processing_count),
      failed_count: Number(t.failed_count),
      issued_amount_cents: Number(t.issued_amount_cents),
      month_issued_count: Number(t.month_issued_count),
      month_issued_amount_cents: Number(t.month_issued_amount_cents),
    },
    recent_invoices: recent,
  });
});

clientRouter.get("/invoices", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE account_id = ? ORDER BY id DESC LIMIT 200`,
    [currentUser(res).account_id],
  );
  res.json(rows);
});

clientRouter.get("/invoices/:id/pdf", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.sendStatus(404);
    return;
  }
  // A nota precisa pertencer à empresa do usuário logado
  const [owned] = await pool.query<RowDataPacket[]>("SELECT id FROM invoices WHERE id = ? AND account_id = ?", [
    id,
    currentUser(res).account_id,
  ]);
  const pdf = owned.length > 0 ? await readInvoicePdf(id) : null;
  if (!pdf) {
    res.sendStatus(404);
    return;
  }
  res.type("application/pdf").send(pdf);
});
