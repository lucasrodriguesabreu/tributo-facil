import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { brasiliaTime } from "../../lib/dates.js";
import { pool } from "../../db/pool.js";

export const AUTHORIZATION_STATUSES = [
  "NOT_REQUESTED",
  "AWAITING_CLIENT",
  "AWAITING_CONFIRMATION",
  "ACTIVE",
  "EXPIRED",
  "CANCELED",
] as const;
export type AuthorizationStatus = (typeof AUTHORIZATION_STATUSES)[number];

export interface Authorization {
  account_id: number;
  status: AuthorizationStatus;
  valid_until: string | null;
  confirmed_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
}

export async function getAuthorization(accountId: number): Promise<Authorization> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT account_id, status, DATE_FORMAT(valid_until, '%Y-%m-%d') AS valid_until, confirmed_at, last_success_at, last_error
     FROM authorizations WHERE account_id = ?`,
    [accountId],
  );
  return (
    (rows[0] as Authorization | undefined) ?? {
      account_id: accountId,
      status: "NOT_REQUESTED",
      valid_until: null,
      confirmed_at: null,
      last_success_at: null,
      last_error: null,
    }
  );
}

// A autorização só vale com status ACTIVE e dentro da validade informada pelo cliente
export function usableAuthorization(auth: Authorization) {
  return auth.status === "ACTIVE" && (!auth.valid_until || auth.valid_until >= brasiliaTime().date);
}

export async function saveAuthorization(
  accountId: number,
  data: { status: AuthorizationStatus; valid_until?: string | null },
) {
  await pool.query(
    `INSERT INTO authorizations (account_id, status, valid_until, confirmed_at)
     VALUES (?, ?, ?, IF(? = 'ACTIVE', NOW(), NULL))
     ON DUPLICATE KEY UPDATE
       confirmed_at = IF(VALUES(status) = 'ACTIVE' AND status <> 'ACTIVE', NOW(), confirmed_at),
       last_error = IF(VALUES(status) = 'ACTIVE', NULL, last_error),
       status = VALUES(status), valid_until = VALUES(valid_until)`,
    [accountId, data.status, data.valid_until ?? null, data.status],
  );
  return getAuthorization(accountId);
}

export async function markAuthorizationSuccess(accountId: number) {
  await pool.query("UPDATE authorizations SET last_success_at = NOW(), last_error = NULL WHERE account_id = ?", [accountId]);
}

// Rejeição por autorização vencida ou inexistente (E0718): bloqueia novas emissões pela plataforma
export async function markAuthorizationProblem(accountId: number, message: string) {
  const [res] = await pool.query<ResultSetHeader>(
    "UPDATE authorizations SET status = 'EXPIRED', last_error = ? WHERE account_id = ? AND status = 'ACTIVE'",
    [message.slice(0, 500), accountId],
  );
  return res.affectedRows > 0;
}
