import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { bearerToken, findSessionUser } from "../modules/auth/sessions.js";

// Aceita o token fixo da API ou a sessão de um usuário ADMIN (login por e-mail e senha)
export const adminAuth: RequestHandler = async (req, res, next) => {
  const raw = bearerToken(req.header("authorization"));
  const token = Buffer.from(raw);
  const expected = Buffer.from(env.ADMIN_API_TOKEN);
  if (token.length === expected.length && timingSafeEqual(token, expected)) {
    next();
    return;
  }
  const user = await findSessionUser(raw);
  if (user?.role !== "ADMIN") {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
};
