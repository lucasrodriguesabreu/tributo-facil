import { Router } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { z } from "zod";
import { pool } from "../../db/pool.js";
import { adminAuth } from "../../middleware/adminAuth.js";
import { storeCertificate } from "../fiscal/certificates.js";

const onlyDigits = (s: string) => s.replace(/\D/g, "");

const fields = {
  name: z.string().trim().min(2).max(160),
  legal_type: z.enum(["CPF", "MEI", "ME"]),
  document: z.string().transform(onlyDigits).pipe(z.string().regex(/^(\d{11}|\d{14})$/, "CPF (11) ou CNPJ (14 dígitos)")),
  // DDI + DDD + número, como o WhatsApp envia (ex.: 5551999999999)
  whatsapp_phone: z.string().transform(onlyDigits).pipe(z.string().regex(/^\d{12,13}$/, "formato 55 + DDD + número")),
  municipal_registration: z.string().trim().max(30).nullish(),
  municipality_code: z.string().regex(/^\d{7}$/, "código IBGE de 7 dígitos").nullish(),
  service_code: z.string().regex(/^\d{6}$/, "código de tributação nacional de 6 dígitos").nullish(),
  email: z.email().max(160).nullish(),
  active: z.boolean().optional(),
};

const createSchema = z.object(fields).refine(
  (a) => (a.legal_type === "CPF") === (a.document.length === 11),
  { message: "CPF exige documento de 11 dígitos; MEI e ME, 14", path: ["document"] },
);

// Documento e tipo não mudam depois do cadastro
const updateSchema = z.object(fields).omit({ document: true, legal_type: true }).partial();

const certificateSchema = z.object({
  pfx_base64: z.string().min(1),
  password: z.string().min(1),
});

const SELECT_ACCOUNT = `SELECT id, name, legal_type, document, whatsapp_phone, municipal_registration,
  municipality_code, service_code, email, active, cert_pfx_enc IS NOT NULL AS has_certificate, created_at
  FROM accounts`;

const invalid = (error: z.ZodError) => ({
  error: "validation_error",
  issues: error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
});

const isDuplicate = (err: unknown) => (err as { code?: string }).code === "ER_DUP_ENTRY";

async function findAccount(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>(`${SELECT_ACCOUNT} WHERE id = ?`, [id]);
  return rows[0] ?? null;
}

export const accountsRouter = Router();
accountsRouter.use(adminAuth);

accountsRouter.get("/", async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(`${SELECT_ACCOUNT} ORDER BY name`);
  res.json(rows);
});

accountsRouter.get("/:id", async (req, res) => {
  const account = await findAccount(Number(req.params.id));
  if (!account) {
    res.sendStatus(404);
    return;
  }
  res.json(account);
});

accountsRouter.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  const a = parsed.data;

  try {
    const [ins] = await pool.query<ResultSetHeader>(
      `INSERT INTO accounts (name, legal_type, document, whatsapp_phone, municipal_registration,
         municipality_code, service_code, email, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.name,
        a.legal_type,
        a.document,
        a.whatsapp_phone,
        a.municipal_registration ?? null,
        a.municipality_code ?? null,
        a.service_code ?? null,
        a.email ?? null,
        a.active ?? true,
      ],
    );
    res.status(201).json(await findAccount(ins.insertId));
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    res.status(409).json({ error: "duplicate", message: "Documento ou WhatsApp já cadastrado" });
  }
});

accountsRouter.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }

  const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    res.status(400).json({ error: "validation_error", message: "Nenhum campo para atualizar" });
    return;
  }

  try {
    // Os nomes de coluna vêm das chaves validadas pelo schema, nunca do corpo bruto
    const set = entries.map(([k]) => `${k} = ?`).join(", ");
    const [upd] = await pool.query<ResultSetHeader>(`UPDATE accounts SET ${set} WHERE id = ?`, [
      ...entries.map(([, v]) => v),
      id,
    ]);
    if (upd.affectedRows === 0) {
      res.sendStatus(404);
      return;
    }
    res.json(await findAccount(id));
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    res.status(409).json({ error: "duplicate", message: "WhatsApp já cadastrado" });
  }
});

accountsRouter.put("/:id/certificate", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = certificateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(invalid(parsed.error));
    return;
  }
  if (!(await findAccount(id))) {
    res.sendStatus(404);
    return;
  }

  try {
    const info = await storeCertificate(id, Buffer.from(parsed.data.pfx_base64, "base64"), parsed.data.password);
    res.json({
      subject: info.subject,
      valid_until: info.notAfter.toISOString(),
      subject_matches_document: info.subjectMatchesDocument,
    });
  } catch (err) {
    res.status(400).json({ error: "invalid_certificate", message: err instanceof Error ? err.message : String(err) });
  }
});

accountsRouter.delete("/:id/certificate", async (req, res) => {
  const [upd] = await pool.query<ResultSetHeader>(
    "UPDATE accounts SET cert_pfx_enc = NULL, cert_password_enc = NULL WHERE id = ?",
    [Number(req.params.id)],
  );
  res.sendStatus(upd.affectedRows === 0 ? 404 : 204);
});
