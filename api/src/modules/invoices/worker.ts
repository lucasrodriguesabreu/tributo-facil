import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { brasiliaTime } from "../../lib/dates.js";
import { brl } from "../../lib/format.js";
import { DomainError } from "../../lib/errors.js";
import { findAccountById, issuerOf, type Account } from "../accounts/repository.js";
import { markAuthorizationProblem, markAuthorizationSuccess } from "../authorizations/service.js";
import { emissor } from "../fiscal/emissor.js";
import { resolveSigner, signerFor, SignerUnavailableError, type Signer } from "../fiscal/signer.js";
import type { AuthorizedNfse, EmitResult, PreparedDps } from "../fiscal/types.js";
import { recordSaleForInvoice } from "../sales/service.js";
import { sendPdf, sendText } from "../whatsapp/client.js";
import { assertCanIssue, resolveIbsCbs } from "./commands.js";
import { savePdf } from "./files.js";
import { allocateDpsNumber } from "./numbering.js";
import { findInvoice, transition, type Invoice } from "./states.js";

const LOCK_SECONDS = 120;
const GIVE_UP_AFTER_MINUTES = 24 * 60;
const DELAY_NOTICE_AFTER_MINUTES = 10;
const MAX_PDF_ATTEMPTS = 20;
const BATCH_SIZE = 20;
const CONCURRENCY = 5;

// 15s, 30s, 1min, 2min... até 15min entre tentativas
const backoffSeconds = (attempts: number) => Math.min(15 * 2 ** Math.max(attempts - 1, 0), 900);
const inSeconds = (seconds: number) => ({ raw: `DATE_ADD(NOW(), INTERVAL ${Math.trunc(seconds)} SECOND)` });
const NOW = { raw: "NOW()" };

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function notify(account: Account, text: string) {
  await sendText(account.whatsapp_phone, text).catch((err) => console.error("falha ao avisar o cliente", err));
}

async function ageMinutes(invoiceId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT TIMESTAMPDIFF(MINUTE, COALESCE(confirmed_at, created_at), NOW()) AS minutes FROM invoices WHERE id = ?",
    [invoiceId],
  );
  return Number(rows[0]?.minutes ?? 0);
}

async function maybeNotifyDelay(inv: Invoice, account: Account) {
  if ((await ageMinutes(inv.id)) < DELAY_NOTICE_AFTER_MINUTES) return;
  const [res] = await pool.query<ResultSetHeader>(
    "UPDATE invoices SET delay_notified_at = NOW() WHERE id = ? AND delay_notified_at IS NULL",
    [inv.id],
  );
  if (res.affectedRows === 1) {
    await notify(account, "Sua nota está demorando mais que o normal. Seguimos tentando e avisamos assim que for autorizada.");
  }
}

async function reject(inv: Invoice, account: Account, from: "QUEUED" | "SENT" | "VERIFYING", code: string, message: string, detail?: unknown) {
  const ok = await transition(
    inv.id,
    from,
    "REJECTED",
    { error_code: code, error_message: message.slice(0, 500), locked_until: null, next_attempt_at: null },
    { type: "rejected", detail: { code, message, dps_id: inv.dps_id, ...(detail as object | undefined) } },
  );
  if (!ok) return;
  await notify(
    account,
    `Não foi possível emitir a nota de ${brl(Number(inv.amount_cents))} para ${inv.customer_name}: ${message}\n\nCorrija os dados e confirme de novo.`,
  );
}

export async function processInvoice(invoiceId: number) {
  const inv = await findInvoice(invoiceId);
  if (!inv) return;
  const account = await findAccountById(inv.account_id);
  if (!account) return;

  switch (inv.status) {
    case "QUEUED":
      return sendQueued(inv, account);
    case "SENT":
      // O processo caiu no meio do envio: antes de qualquer reenvio é preciso saber se a nota existe
      if (await transition(inv.id, "SENT", "VERIFYING", { next_attempt_at: NOW, locked_until: null }, { type: "lock_expired" })) {
        return verify((await findInvoice(inv.id))!, account);
      }
      return;
    case "VERIFYING":
      return verify(inv, account);
    case "ISSUED":
      return deliverPdf(inv, account);
  }
}

async function sendQueued(inv: Invoice, account: Account) {
  const claimed = await transition(
    inv.id,
    "QUEUED",
    "SENT",
    { attempts: { raw: "attempts + 1" }, locked_until: inSeconds(LOCK_SECONDS), next_attempt_at: null },
    { type: "send_attempt", detail: { attempt: inv.attempts + 1 } },
  );
  if (!claimed) return;

  let signer: Signer;
  let dps: PreparedDps;
  try {
    ({ signer, dps } = await prepare(inv, account));
  } catch (err) {
    if (err instanceof DomainError || err instanceof SignerUnavailableError) {
      return reject(inv, account, "SENT", err instanceof DomainError ? err.code : "signer_unavailable", err.message);
    }
    console.error(`falha ao preparar a DPS da nota ${inv.id}`, err);
    await transition(
      inv.id,
      "SENT",
      "QUEUED",
      { next_attempt_at: inSeconds(backoffSeconds(inv.attempts + 1)), locked_until: null },
      { type: "prepare_error", detail: errorMessage(err) },
    );
    return;
  }

  let result: EmitResult;
  try {
    result = await emissor.emitir(dps, signer.cert);
  } catch (err) {
    result = { state: "unknown", reason: errorMessage(err) };
  }
  await applyEmit(inv, account, result);
}

// Monta e assina a DPS e grava o XML antes de qualquer envio; reenvios reaproveitam exatamente o mesmo XML
async function prepare(inv: Invoice, account: Account): Promise<{ signer: Signer; dps: PreparedDps }> {
  if (inv.dps_xml && inv.dps_id) {
    return { signer: await signerFor(account.id, inv.signer), dps: { dpsId: inv.dps_id, xml: inv.dps_xml } };
  }

  assertCanIssue(account);
  const ibsCbs = await resolveIbsCbs(brasiliaTime().date);
  const signer = await resolveSigner(account.id);
  const nDps = inv.dps_number ?? (await allocateDpsNumber(account.id));

  const dps = emissor.prepararDps(
    {
      issuer: issuerOf(account),
      nDps,
      customerName: inv.customer_name,
      customerDocument: inv.customer_document,
      cTribNac: inv.c_trib_nac!,
      nbs: inv.nbs,
      serviceDescription: inv.service_description,
      amountCents: Number(inv.amount_cents),
      serviceDate: inv.service_date ?? brasiliaTime().date,
      ibsCbs,
    },
    signer.cert,
  );

  await pool.query(
    `UPDATE invoices SET dps_number = ?, dps_id = ?, dps_xml = ?, environment = ?, signer = ?
     WHERE id = ? AND status = 'SENT'`,
    [nDps, dps.dpsId, dps.xml, emissor.environment, signer.kind, inv.id],
  );
  return { signer, dps };
}

async function applyEmit(inv: Invoice, account: Account, result: EmitResult) {
  switch (result.state) {
    case "authorized":
      return onAuthorized(inv, account, "SENT", result);
    case "rejected":
      if (result.authorizationProblem) await markAuthorizationProblem(account.id, result.message);
      return reject(inv, account, "SENT", result.code, result.message);
    case "unknown":
      await transition(
        inv.id,
        "SENT",
        "VERIFYING",
        { next_attempt_at: inSeconds(backoffSeconds(inv.attempts + 1)), locked_until: null },
        { type: "send_unknown", detail: result.reason },
      );
      return maybeNotifyDelay(inv, account);
  }
}

async function verify(inv: Invoice, account: Account) {
  const [claim] = await pool.query<ResultSetHeader>(
    `UPDATE invoices SET locked_until = DATE_ADD(NOW(), INTERVAL ${LOCK_SECONDS} SECOND)
     WHERE id = ? AND status = 'VERIFYING' AND (locked_until IS NULL OR locked_until < NOW())`,
    [inv.id],
  );
  if (claim.affectedRows === 0) return;

  if (!inv.dps_id) {
    return reject(inv, account, "VERIFYING", "dps_unknown", "Não foi possível identificar a DPS desta nota. Nossa equipe vai verificar.");
  }
  if ((await ageMinutes(inv.id)) >= GIVE_UP_AFTER_MINUTES) {
    return reject(
      inv,
      account,
      "VERIFYING",
      "timeout",
      "Sem resposta da Sefin Nacional há mais de 24 horas. Nossa equipe vai verificar se a nota foi gerada.",
    );
  }

  let lookup;
  try {
    lookup = await emissor.consultar(inv.dps_id, (await signerFor(account.id, inv.signer)).cert);
  } catch (err) {
    lookup = { state: "error" as const, message: errorMessage(err) };
  }

  if (lookup.state === "found") return onAuthorized(inv, account, "VERIFYING", lookup);

  if (lookup.state === "not_found") {
    // A consulta mostrou que a nota não existe: só agora é seguro reenviar a mesma DPS
    await transition(inv.id, "VERIFYING", "QUEUED", { next_attempt_at: NOW, locked_until: null }, { type: "not_found_requeue" });
    return;
  }

  await pool.query(
    `UPDATE invoices SET attempts = attempts + 1, locked_until = NULL,
       next_attempt_at = DATE_ADD(NOW(), INTERVAL ? SECOND) WHERE id = ? AND status = 'VERIFYING'`,
    [backoffSeconds(inv.attempts + 1), inv.id],
  );
  await pool.query("INSERT INTO invoice_events (invoice_id, type, detail) VALUES (?, 'verify_error', ?)", [inv.id, lookup.message]);
  await maybeNotifyDelay(inv, account);
}

async function onAuthorized(inv: Invoice, account: Account, from: "SENT" | "VERIFYING", nfse: AuthorizedNfse) {
  const ok = await transition(
    inv.id,
    from,
    "ISSUED",
    {
      access_key: nfse.accessKey,
      nfse_xml: nfse.xml,
      number: nfse.number,
      issued_at: NOW,
      error_code: null,
      error_message: null,
      locked_until: null,
      attempts: 0,
      next_attempt_at: NOW,
    },
    { type: "authorized", detail: { number: nfse.number, access_key: nfse.accessKey, dps_id: inv.dps_id } },
  );
  if (!ok) return;

  const issued = (await findInvoice(inv.id))!;
  if (issued.signer === "PLATFORM") await markAuthorizationSuccess(account.id);
  await recordSaleForInvoice(account, issued).catch((err) => console.error(`falha ao registrar a venda da nota ${inv.id}`, err));
  await deliverPdf(issued, account);
}

// A nota já está autorizada; falha ao baixar o PDF só atrasa a entrega e é repetida pelo worker
async function deliverPdf(inv: Invoice, account: Account) {
  if (inv.pdf_path || !inv.access_key) return;

  try {
    const pdf = await emissor.baixarPdf(inv.access_key, (await signerFor(account.id, inv.signer)).cert);
    const relPath = await savePdf(inv.id, pdf);
    const [upd] = await pool.query<ResultSetHeader>(
      "UPDATE invoices SET pdf_path = ?, next_attempt_at = NULL WHERE id = ? AND pdf_path IS NULL",
      [relPath, inv.id],
    );
    if (upd.affectedRows === 1) {
      await sendPdf(account.whatsapp_phone, pdf, `nota-${inv.number}.pdf`, `Nota fiscal nº ${inv.number} emitida.`).catch((err) =>
        console.error(`falha ao enviar o PDF da nota ${inv.id}`, err),
      );
    }
  } catch (err) {
    const attempts = inv.attempts + 1;
    const giveUp = attempts >= MAX_PDF_ATTEMPTS;
    await pool.query(
      `UPDATE invoices SET attempts = ?, next_attempt_at = ${giveUp ? "NULL" : `DATE_ADD(NOW(), INTERVAL ${backoffSeconds(attempts)} SECOND)`}
       WHERE id = ?`,
      [attempts, inv.id],
    );
    await pool.query("INSERT INTO invoice_events (invoice_id, type, detail) VALUES (?, 'pdf_error', ?)", [inv.id, errorMessage(err)]);
    if (attempts === 1) {
      await notify(account, `Nota fiscal nº ${inv.number} emitida. O PDF ainda não ficou disponível; enviaremos assim que possível.`);
    }
  }
}

async function dueInvoiceIds() {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM invoices
     WHERE (status IN ('QUEUED', 'VERIFYING') AND next_attempt_at <= NOW() AND (locked_until IS NULL OR locked_until < NOW()))
        OR (status = 'SENT' AND locked_until < NOW())
        OR (status = 'ISSUED' AND pdf_path IS NULL AND next_attempt_at <= NOW())
     ORDER BY id LIMIT ?`,
    [BATCH_SIZE],
  );
  return rows.map((r) => r.id as number);
}

let running = false;

export async function processDueInvoices() {
  if (running) return;
  running = true;
  try {
    const ids = await dueInvoiceIds();
    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      await Promise.allSettled(
        ids.slice(i, i + CONCURRENCY).map((id) =>
          processInvoice(id).catch((err) => console.error(`erro ao processar a nota ${id}`, err)),
        ),
      );
    }
  } finally {
    running = false;
  }
}

export function startInvoiceWorker(intervalMs = 5_000) {
  const timer = setInterval(() => {
    processDueInvoices().catch((err) => console.error("erro no worker de notas", err));
  }, intervalMs);
  timer.unref();
}
