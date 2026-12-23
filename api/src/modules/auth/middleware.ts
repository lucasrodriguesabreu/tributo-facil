import type { RequestHandler } from "express";
import { bearerToken, findSessionUser, type Role, type SessionUser } from "./sessions.js";

export const currentUser = (res: { locals: Record<string, unknown> }) => res.locals.user as SessionUser;

export const requireRole =
  (role: Role): RequestHandler =>
  async (req, res, next) => {
    const user = await findSessionUser(bearerToken(req.header("authorization")));
    if (!user || user.role !== role) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    res.locals.user = user;
    next();
  };
