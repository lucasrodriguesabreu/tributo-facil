import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";

export const adminAuth: RequestHandler = (req, res, next) => {
  const token = Buffer.from(req.header("authorization")?.replace(/^Bearer /, "") ?? "");
  const expected = Buffer.from(env.ADMIN_API_TOKEN);
  if (token.length !== expected.length || !timingSafeEqual(token, expected)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
};
