import { createHash, randomBytes } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";

export type Role = "CLIENT" | "ADMIN";

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  account_id: number | null;
}

const SESSION_TTL_HOURS = 12;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(userId: number) {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))",
    [hashToken(token), userId, SESSION_TTL_HOURS],
  );
  return token;
}

export async function findSessionUser(token: string): Promise<SessionUser | null> {
  if (!token) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT u.id, u.email, u.name, u.role, u.account_id
     FROM user_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.active = 1`,
    [hashToken(token)],
  );
  return (rows[0] as SessionUser | undefined) ?? null;
}

export async function destroySession(token: string) {
  await pool.query("DELETE FROM user_sessions WHERE token_hash = ?", [hashToken(token)]);
}

export async function purgeExpiredSessions() {
  await pool.query("DELETE FROM user_sessions WHERE expires_at <= NOW()");
}

export const bearerToken = (header: string | undefined) => header?.match(/^Bearer (.+)$/)?.[1] ?? "";
