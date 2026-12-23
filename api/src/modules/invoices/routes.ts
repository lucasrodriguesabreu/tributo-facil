import { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { adminAuth } from "../../middleware/adminAuth.js";
import { readInvoicePdf } from "./files.js";

export const invoicesRouter = Router();
invoicesRouter.use(adminAuth);

invoicesRouter.get("/", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT i.id, i.account_id, i.number, i.status, i.origin, i.customer_name, i.customer_document, i.amount_cents,
            i.error_code, i.error_message, i.issued_at, i.created_at, a.name AS account_name
     FROM invoices i JOIN accounts a ON a.id = i.account_id
     ORDER BY i.id DESC LIMIT 200`,
  );
  res.json(rows);
});

// Histórico completo da nota (somente inclusão)
invoicesRouter.get("/:id/events", async (req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT id, type, from_status, to_status, detail, created_at FROM invoice_events WHERE invoice_id = ? ORDER BY id",
    [Number(req.params.id)],
  );
  res.json(rows);
});

invoicesRouter.get("/:id/pdf", async (req, res) => {
  const id = Number(req.params.id);
  const pdf = Number.isInteger(id) ? await readInvoicePdf(id) : null;
  if (!pdf) {
    res.sendStatus(404);
    return;
  }
  res.type("application/pdf").send(pdf);
});
