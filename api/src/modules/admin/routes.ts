import { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { requireRole } from "../auth/middleware.js";
import { platformCertificateStatus } from "../fiscal/certificates.js";

export const adminRouter = Router();
adminRouter.use(requireRole("ADMIN"));

adminRouter.get("/summary", async (_req, res) => {
  const [accounts] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(active = 1), 0) AS active,
            COALESCE(SUM(legal_type = 'CPF'), 0) AS cpf,
            COALESCE(SUM(legal_type = 'MEI'), 0) AS mei,
            COALESCE(SUM(legal_type = 'ME'), 0) AS me
     FROM accounts`,
  );
  const [invoices] = await pool.query<RowDataPacket[]>(
    `SELECT
       COALESCE(SUM(status = 'ISSUED'), 0) AS issued_count,
       COALESCE(SUM(status IN ('QUEUED', 'SENT', 'VERIFYING')), 0) AS processing_count,
       COALESCE(SUM(status = 'REJECTED'), 0) AS failed_count,
       COALESCE(SUM(CASE WHEN status = 'ISSUED' THEN amount_cents END), 0) AS issued_amount_cents,
       COALESCE(SUM(status = 'ISSUED' AND issued_at >= DATE_FORMAT(NOW(), '%Y-%m-01')), 0) AS month_issued_count
     FROM invoices`,
  );

  const a = accounts[0]!;
  const i = invoices[0]!;
  res.json({
    accounts: {
      total: Number(a.total),
      active: Number(a.active),
      cpf: Number(a.cpf),
      mei: Number(a.mei),
      me: Number(a.me),
    },
    invoices: {
      issued_count: Number(i.issued_count),
      processing_count: Number(i.processing_count),
      failed_count: Number(i.failed_count),
      issued_amount_cents: Number(i.issued_amount_cents),
      month_issued_count: Number(i.month_issued_count),
    },
    platform_certificate: await platformCertificateStatus(),
  });
});

adminRouter.get("/clients", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT a.id, a.name, a.legal_type, a.document, a.email, a.whatsapp_phone, a.active, a.created_at,
            COUNT(i.id) AS invoices_total,
            COALESCE(SUM(i.status = 'ISSUED'), 0) AS invoices_issued,
            au.status AS authorization_status, au.valid_until AS authorization_valid_until,
            COALESCE(SUM(CASE WHEN i.status = 'ISSUED' THEN i.amount_cents END), 0) AS issued_amount_cents,
            MAX(i.created_at) AS last_invoice_at
     FROM accounts a LEFT JOIN invoices i ON i.account_id = a.id
     LEFT JOIN authorizations au ON au.account_id = a.id
     GROUP BY a.id, au.status, au.valid_until
     ORDER BY a.name`,
  );
  res.json(
    rows.map((r) => ({
      ...r,
      invoices_total: Number(r.invoices_total),
      invoices_issued: Number(r.invoices_issued),
      issued_amount_cents: Number(r.issued_amount_cents),
    })),
  );
});
