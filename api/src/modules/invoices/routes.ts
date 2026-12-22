import { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { adminAuth } from "../../middleware/adminAuth.js";
import { readInvoicePdf } from "./service.js";

export const invoicesRouter = Router();
invoicesRouter.use(adminAuth);

invoicesRouter.get("/", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT i.id, i.number, i.status, i.customer_name, i.customer_document, i.amount_cents,
            i.error_message, i.issued_at, i.created_at, a.name AS account_name
     FROM invoices i JOIN accounts a ON a.id = i.account_id
     ORDER BY i.id DESC LIMIT 200`,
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
