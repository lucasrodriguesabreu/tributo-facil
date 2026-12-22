import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { env } from "../../config/env.js";
import { pool } from "../../db/pool.js";
import { createNfeProvider, type Issuer, type ProviderStatus } from "../nfe/provider.js";
import { sendPdf, sendText } from "../whatsapp/client.js";
import type { InvoiceRequest } from "../whatsapp/parser.js";

const provider = createNfeProvider();

export interface Account extends RowDataPacket {
  id: number;
  name: string;
  legal_type: "CPF" | "MEI" | "ME";
  document: string;
  whatsapp_phone: string;
  municipal_registration: string | null;
  municipality_code: string | null;
  service_code: string | null;
}

interface PendingInvoice extends RowDataPacket {
  id: number;
  account_id: number;
  provider_ref: string;
}

const POLL_INTERVAL_MS = 3_000;
const INLINE_POLL_ATTEMPTS = 30;
const GIVE_UP_AFTER_MINUTES = 30;

const issuerOf = (a: Account): Issuer => ({
  accountId: a.id,
  name: a.name,
  document: a.document,
  legalType: a.legal_type,
  municipalRegistration: a.municipal_registration,
  municipalityCode: a.municipality_code,
  serviceCode: a.service_code,
});

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function findAccountByPhone(phone: string) {
  const [rows] = await pool.query<Account[]>(
    "SELECT * FROM accounts WHERE whatsapp_phone = ? AND active = 1 LIMIT 1",
    [phone],
  );
  return rows[0] ?? null;
}

export async function issueAndDeliver(account: Account, req: InvoiceRequest) {
  const [ins] = await pool.query<ResultSetHeader>(
    `INSERT INTO invoices (account_id, customer_name, customer_document, service_description, amount_cents)
     VALUES (?, ?, ?, ?, ?)`,
    [account.id, req.customerName, req.customerDocument, req.serviceDescription, req.amountCents],
  );
  const invoiceId = ins.insertId;
  const ref = `tf-${invoiceId}`;

  try {
    await pool.query("UPDATE invoices SET provider_ref = ? WHERE id = ?", [ref, invoiceId]);
    const first = await provider.submit(ref, { issuer: issuerOf(account), ...req });
    if (await apply(invoiceId, account.whatsapp_phone, first)) return;
  } catch (err) {
    console.error(`falha ao enviar nota ${invoiceId}`, err);
    await fail(invoiceId, account.whatsapp_phone, errorMessage(err));
    return;
  }

  // Se não resolver neste intervalo, o reconciliador em background conclui depois
  for (let i = 0; i < INLINE_POLL_ATTEMPTS; i++) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    if (await check(invoiceId, ref, account)) return;
  }
}

async function check(invoiceId: number, ref: string, account: Account): Promise<boolean> {
  let result: ProviderStatus;
  try {
    result = await provider.status(ref, issuerOf(account));
  } catch (err) {
    console.error(`erro ao consultar nota ${invoiceId}`, err);
    return false;
  }
  return apply(invoiceId, account.whatsapp_phone, result);
}

// Retorna true quando a nota saiu de "processando" (emitida ou com falha)
async function apply(invoiceId: number, phone: string, result: ProviderStatus): Promise<boolean> {
  if (result.state === "processing") return false;

  if (result.state === "failed") {
    await fail(invoiceId, phone, result.message);
    return true;
  }

  const relPath = path.join("invoices", `${invoiceId}.pdf`);
  const absPath = path.resolve(env.STORAGE_DIR, relPath);
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, result.pdf);

  // O filtro por status evita entrega duplicada quando o polling e o reconciliador se cruzam
  const [upd] = await pool.query<ResultSetHeader>(
    `UPDATE invoices SET status = 'ISSUED', number = ?, pdf_path = ?, issued_at = NOW()
     WHERE id = ? AND status = 'PROCESSING'`,
    [result.number, relPath, invoiceId],
  );
  if (upd.affectedRows === 1) {
    await sendPdf(phone, result.pdf, `nota-${result.number}.pdf`, `Nota fiscal nº ${result.number} emitida.`).catch(
      (err) => console.error(`falha ao enviar PDF da nota ${invoiceId}`, err),
    );
  }
  return true;
}

async function fail(invoiceId: number, phone: string, message: string) {
  const [upd] = await pool.query<ResultSetHeader>(
    "UPDATE invoices SET status = 'FAILED', error_message = ? WHERE id = ? AND status = 'PROCESSING'",
    [message.slice(0, 500), invoiceId],
  );
  if (upd.affectedRows === 0) return;
  await sendText(phone, "Não foi possível emitir sua nota. Nossa equipe foi avisada e entrará em contato.").catch(
    () => {},
  );
}

export async function reconcilePendingInvoices() {
  const [rows] = await pool.query<PendingInvoice[]>(
    `SELECT id, account_id, provider_ref FROM invoices
     WHERE status = 'PROCESSING' AND provider_ref IS NOT NULL
       AND created_at < NOW() - INTERVAL 2 MINUTE
     ORDER BY id LIMIT 50`,
  );
  for (const row of rows) {
    const [accounts] = await pool.query<Account[]>("SELECT * FROM accounts WHERE id = ?", [row.account_id]);
    const account = accounts[0];
    if (!account) continue;

    if (!(await check(row.id, row.provider_ref, account))) {
      await pool.query(
        `UPDATE invoices SET status = 'FAILED', error_message = 'Sem resposta do provedor'
         WHERE id = ? AND status = 'PROCESSING' AND created_at < NOW() - INTERVAL ? MINUTE`,
        [row.id, GIVE_UP_AFTER_MINUTES],
      );
    }
  }
}

export async function readInvoicePdf(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT pdf_path FROM invoices WHERE id = ?", [id]);
  const rel = rows[0]?.pdf_path as string | undefined;
  if (!rel) return null;
  return readFile(path.resolve(env.STORAGE_DIR, rel));
}
