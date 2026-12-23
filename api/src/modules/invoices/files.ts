import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RowDataPacket } from "mysql2";
import { env } from "../../config/env.js";
import { pool } from "../../db/pool.js";

export async function savePdf(invoiceId: number, pdf: Buffer) {
  const relPath = path.join("invoices", `${invoiceId}.pdf`);
  const absPath = path.resolve(env.STORAGE_DIR, relPath);
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, pdf);
  return relPath;
}

export async function readInvoicePdf(id: number, accountId?: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT pdf_path FROM invoices WHERE id = ?${accountId === undefined ? "" : " AND account_id = ?"}`,
    accountId === undefined ? [id] : [id, accountId],
  );
  const rel = rows[0]?.pdf_path as string | undefined;
  if (!rel) return null;
  return readFile(path.resolve(env.STORAGE_DIR, rel));
}
