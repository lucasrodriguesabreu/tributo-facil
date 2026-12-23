import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { brasiliaTime, isIsoDate } from "../../lib/dates.js";
import { DomainError } from "../../lib/errors.js";
import { brl } from "../../lib/format.js";
import type { Account } from "../accounts/repository.js";
import { annualLimitCents } from "../fiscal/rules.js";
import { taxpayerProfile } from "../taxpayers/index.js";
import { sendText } from "../whatsapp/client.js";
import type { Invoice } from "../invoices/states.js";

export interface LimitStatus {
  year: number;
  limit_cents: number;
  used_cents: number;
  remaining_cents: number;
  percent: number;
  month_cents: number;
}

const THRESHOLDS = [70, 90, 100] as const;

// Acompanha o limite anual de faturamento; null para modalidades sem limite (ME, CPF)
export async function limitStatus(account: Account, year = brasiliaTime().year): Promise<LimitStatus | null> {
  const rule = taxpayerProfile(account.legal_type).annualLimitRule;
  if (!rule) return null;

  const today = brasiliaTime();
  const referenceDate = year === today.year ? today.date : `${year}-12-31`;
  const limit = await annualLimitCents(rule, referenceDate);
  if (!limit) return null;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS used,
            COALESCE(SUM(CASE WHEN DATE_FORMAT(sold_at, '%Y-%m') = ? THEN amount_cents END), 0) AS month_total
     FROM sales WHERE account_id = ? AND YEAR(sold_at) = ? AND voided_at IS NULL`,
    [`${year}-${today.date.slice(5, 7)}`, account.id, year],
  );
  const used = Number(rows[0]!.used);
  return {
    year,
    limit_cents: limit,
    used_cents: used,
    remaining_cents: Math.max(limit - used, 0),
    percent: Math.round((used / limit) * 1000) / 10,
    month_cents: Number(rows[0]!.month_total),
  };
}

const alertText = (threshold: number, s: LimitStatus) => {
  const usage = `${brl(s.used_cents)} de ${brl(s.limit_cents)} em ${s.year}`;
  if (threshold >= 100) {
    return `Atenção: você atingiu o limite anual do MEI (${usage}). Fale com o seu contador sobre o enquadramento antes de emitir novas notas.`;
  }
  return `Atenção: você já usou ${threshold}% do limite anual do MEI (${usage}).`;
};

async function sendLimitAlerts(account: Account, status: LimitStatus) {
  const inserted: number[] = [];
  for (const threshold of THRESHOLDS.filter((t) => t <= status.percent)) {
    const [res] = await pool.query<ResultSetHeader>(
      "INSERT IGNORE INTO limit_alerts (account_id, year, threshold) VALUES (?, ?, ?)",
      [account.id, status.year, threshold],
    );
    if (res.affectedRows === 1) inserted.push(threshold);
  }
  if (inserted.length > 0) {
    await sendText(account.whatsapp_phone, alertText(Math.max(...inserted), status)).catch((err) =>
      console.error("falha ao enviar aviso de limite", err),
    );
  }
}

export interface SaleInput {
  description: string;
  amountCents: number;
  soldAt?: string;
  customerName?: string | null;
}

export async function registerSale(account: Account, input: SaleInput) {
  const today = brasiliaTime().date;
  if (input.soldAt && (!isIsoDate(input.soldAt) || input.soldAt > today)) {
    throw new DomainError("invalid_date", "Data da venda inválida");
  }
  const [ins] = await pool.query<ResultSetHeader>(
    "INSERT INTO sales (account_id, customer_name, description, amount_cents, sold_at) VALUES (?, ?, ?, ?, ?)",
    [account.id, input.customerName ?? null, input.description, input.amountCents, input.soldAt ?? today],
  );
  const status = await limitStatus(account);
  if (status) await sendLimitAlerts(account, status);
  return { id: ins.insertId, limit: status };
}

export async function findSale(accountId: number, saleId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, customer_name, description, amount_cents, DATE_FORMAT(sold_at, '%Y-%m-%d') AS sold_at, invoice_id
     FROM sales WHERE id = ? AND account_id = ? AND voided_at IS NULL`,
    [saleId, accountId],
  );
  return rows[0] ?? null;
}

export async function listSales(accountId: number, limit = 100) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, customer_name, description, amount_cents, DATE_FORMAT(sold_at, '%Y-%m-%d') AS sold_at, invoice_id, created_at
     FROM sales WHERE account_id = ? AND voided_at IS NULL ORDER BY sold_at DESC, id DESC LIMIT ?`,
    [accountId, limit],
  );
  return rows;
}

// Nota autorizada: vincula à venda registrada antes ou cria a venda correspondente
export async function recordSaleForInvoice(account: Account, invoice: Invoice) {
  if (invoice.sale_id) {
    await pool.query("UPDATE sales SET invoice_id = ? WHERE id = ? AND account_id = ? AND invoice_id IS NULL", [
      invoice.id,
      invoice.sale_id,
      account.id,
    ]);
    return;
  }
  const [res] = await pool.query<ResultSetHeader>(
    `INSERT IGNORE INTO sales (account_id, customer_name, description, amount_cents, sold_at, invoice_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      account.id,
      invoice.customer_name,
      invoice.service_description.slice(0, 500),
      invoice.amount_cents,
      invoice.service_date ?? brasiliaTime().date,
      invoice.id,
    ],
  );
  if (res.affectedRows === 1) {
    const status = await limitStatus(account);
    if (status) await sendLimitAlerts(account, status);
  }
}

// Nota cancelada: a venda criada pela nota deixa de contar; uma venda registrada antes apenas perde o vínculo
export async function releaseSaleForInvoice(invoice: Invoice) {
  if (invoice.sale_id) {
    await pool.query("UPDATE sales SET invoice_id = NULL WHERE invoice_id = ?", [invoice.id]);
  } else {
    await pool.query("UPDATE sales SET voided_at = NOW() WHERE invoice_id = ?", [invoice.id]);
  }
}
