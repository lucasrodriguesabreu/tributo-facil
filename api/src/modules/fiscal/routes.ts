import { Router } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { z } from "zod";
import { pool } from "../../db/pool.js";
import { adminAuth } from "../../middleware/adminAuth.js";
import { AUTHORIZATION_STATUSES, getAuthorization, saveAuthorization } from "../authorizations/service.js";
import { platformCertificateStatus, storePlatformCertificate } from "./certificates.js";

// Configuração fiscal da plataforma: catálogo de serviços, autorização dos clientes e certificado
export const fiscalRouter = Router();

const invalid = (error: z.ZodError) => ({
  error: "validation_error",
  issues: error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
});

const idParam = (value: string | string[] | undefined) => Number(Array.isArray(value) ? value[0] : value);

const serviceSchema = z.object({
  popular_name: z.string().trim().min(2).max(120),
  c_trib_nac: z.string().regex(/^\d{6}$/, "código de tributação nacional de 6 dígitos"),
  nbs: z.string().regex(/^\d{9}$/, "NBS de 9 dígitos").nullish(),
  default_description: z.string().trim().max(500).nullish(),
  notes: z.string().trim().max(500).nullish(),
  valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  valid_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

const SERVICE_COLUMNS = `id, popular_name, c_trib_nac, nbs, default_description, notes,
  DATE_FORMAT(valid_from, '%Y-%m-%d') AS valid_from, DATE_FORMAT(valid_to, '%Y-%m-%d') AS valid_to`;

fiscalRouter.get("/services", adminAuth, async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT ${SERVICE_COLUMNS} FROM services ORDER BY popular_name, valid_from`);
  res.json(rows);
});

fiscalRouter.post("/services", adminAuth, async (req, res) => {
  const parsed = serviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const s = parsed.data;
  const [ins] = await pool.query<ResultSetHeader>(
    `INSERT INTO services (popular_name, c_trib_nac, nbs, default_description, notes, valid_from, valid_to)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [s.popular_name, s.c_trib_nac, s.nbs ?? null, s.default_description ?? null, s.notes ?? null, s.valid_from, s.valid_to ?? null],
  );
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT ${SERVICE_COLUMNS} FROM services WHERE id = ?`, [ins.insertId]);
  res.status(201).json(rows[0]);
});

// Para mudar código ou vigência de um serviço, encerre a versão atual (valid_to) e crie outra
fiscalRouter.patch("/services/:id", adminAuth, async (req, res) => {
  const parsed = serviceSchema.pick({ valid_to: true, notes: true, default_description: true }).partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    res.status(400).json({ error: "validation_error", message: "Nenhum campo para atualizar" });
    return;
  }
  // Os nomes de coluna vêm das chaves validadas pelo schema, nunca do corpo bruto
  const [upd] = await pool.query<ResultSetHeader>(`UPDATE services SET ${entries.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`, [
    ...entries.map(([, v]) => v),
    idParam(req.params.id),
  ]);
  if (upd.affectedRows === 0) {
    res.sendStatus(404);
    return;
  }
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT ${SERVICE_COLUMNS} FROM services WHERE id = ?`, [idParam(req.params.id)]);
  res.json(rows[0]);
});

fiscalRouter.get("/accounts/:id/services", adminAuth, async (req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT s.id, s.popular_name, s.c_trib_nac, s.nbs, DATE_FORMAT(s.valid_from, '%Y-%m-%d') AS valid_from,
            DATE_FORMAT(s.valid_to, '%Y-%m-%d') AS valid_to
     FROM account_services a JOIN services s ON s.id = a.service_id WHERE a.account_id = ? ORDER BY s.popular_name`,
    [idParam(req.params.id)],
  );
  res.json(rows);
});

fiscalRouter.put("/accounts/:id/services", adminAuth, async (req, res) => {
  const parsed = z.object({ service_ids: z.array(z.number().int().positive()).max(100) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const accountId = idParam(req.params.id);
  const [accounts] = await pool.query<RowDataPacket[]>("SELECT id FROM accounts WHERE id = ?", [accountId]);
  if (!accounts[0]) {
    res.sendStatus(404);
    return;
  }

  const ids = [...new Set(parsed.data.service_ids)];
  if (ids.length > 0) {
    const [found] = await pool.query<RowDataPacket[]>("SELECT id FROM services WHERE id IN (?)", [ids]);
    if (found.length !== ids.length) {
      res.status(400).json({ error: "validation_error", message: "Serviço inexistente na lista" });
      return;
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("DELETE FROM account_services WHERE account_id = ?", [accountId]);
    if (ids.length > 0) {
      await conn.query("INSERT INTO account_services (account_id, service_id) VALUES ?", [ids.map((id) => [accountId, id])]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  res.json({ account_id: accountId, service_ids: ids });
});

fiscalRouter.get("/accounts/:id/authorization", adminAuth, async (req, res) => {
  res.json(await getAuthorization(idParam(req.params.id)));
});

// A equipe registra o andamento da procuração na Receita (cliente autorizou, equipe confirmou em “Recebidas”)
fiscalRouter.put("/accounts/:id/authorization", adminAuth, async (req, res) => {
  const parsed = z
    .object({
      status: z.enum(AUTHORIZATION_STATUSES),
      valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    })
    .refine((a) => a.status !== "ACTIVE" || !!a.valid_until, { message: "Informe a validade da autorização", path: ["valid_until"] })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const accountId = idParam(req.params.id);
  const [accounts] = await pool.query<RowDataPacket[]>("SELECT id FROM accounts WHERE id = ?", [accountId]);
  if (!accounts[0]) {
    res.sendStatus(404);
    return;
  }
  res.json(await saveAuthorization(accountId, parsed.data));
});

fiscalRouter.get("/fiscal/platform-certificate", adminAuth, async (_req, res) => {
  const status = await platformCertificateStatus();
  res.json(status ? { configured: true, ...status, expiring_soon: status.days_left <= 30 } : { configured: false });
});

fiscalRouter.put("/fiscal/platform-certificate", adminAuth, async (req, res) => {
  const parsed = z.object({ pfx_base64: z.string().min(1), password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  try {
    const cert = await storePlatformCertificate(Buffer.from(parsed.data.pfx_base64, "base64"), parsed.data.password);
    res.json({ subject: cert.subject, valid_until: cert.notAfter.toISOString() });
  } catch (err) {
    res.status(400).json({ error: "invalid_certificate", message: err instanceof Error ? err.message : String(err) });
  }
});
