import { Router, type RequestHandler } from "express";
import type { RowDataPacket } from "mysql2";
import { z } from "zod";
import { pool } from "../../db/pool.js";
import { DUMMY_HASH, verifyPassword } from "./password.js";
import { bearerToken, createSession, destroySession, findSessionUser } from "./sessions.js";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(160).pipe(z.email()),
  password: z.string().min(1).max(200),
});

// Limite simples em memória: 5 falhas por e-mail+IP a cada 15 minutos
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;
const failures = new Map<string, { count: number; resetAt: number }>();

const limiterKey = (email: string, ip: string | undefined) => `${email}|${ip ?? ""}`;

function isBlocked(key: string) {
  const entry = failures.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    failures.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

function registerFailure(key: string) {
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= Date.now()) failures.set(key, { count: 1, resetAt: Date.now() + WINDOW_MS });
  else entry.count += 1;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of failures) if (entry.resetAt <= now) failures.delete(key);
}, WINDOW_MS).unref();

export const authRouter = Router();

const login: RequestHandler = async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: "Informe e-mail e senha válidos" });
    return;
  }
  const { email, password } = parsed.data;
  const key = limiterKey(email, req.ip);
  if (isBlocked(key)) {
    res.status(429).json({ error: "too_many_attempts", message: "Muitas tentativas. Tente novamente em alguns minutos." });
    return;
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT id, email, name, role, account_id, password_hash, active FROM users WHERE email = ?",
    [email],
  );
  const user = rows[0];
  const valid = await verifyPassword(password, (user?.password_hash as string | undefined) ?? DUMMY_HASH);
  if (!user || !user.active || !valid) {
    registerFailure(key);
    res.status(401).json({ error: "invalid_credentials", message: "E-mail ou senha incorretos" });
    return;
  }

  failures.delete(key);
  await pool.query("UPDATE users SET last_login_at = NOW() WHERE id = ?", [user.id]);
  const token = await createSession(user.id as number);
  res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
};

authRouter.post("/login", login);

authRouter.get("/me", async (req, res) => {
  const user = await findSessionUser(bearerToken(req.header("authorization")));
  if (!user) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role } });
});

authRouter.post("/logout", async (req, res) => {
  const token = bearerToken(req.header("authorization"));
  if (token) await destroySession(token);
  res.sendStatus(204);
});
