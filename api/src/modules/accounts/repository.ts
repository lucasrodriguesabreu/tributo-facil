import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import type { Issuer } from "../fiscal/types.js";
import type { LegalType } from "../taxpayers/index.js";

export interface Account extends RowDataPacket {
  id: number;
  name: string;
  legal_type: LegalType;
  document: string;
  whatsapp_phone: string;
  municipal_registration: string | null;
  municipality_code: string | null;
  service_code: string | null;
  active: number;
}

export async function findAccountById(id: number) {
  const [rows] = await pool.query<Account[]>("SELECT * FROM accounts WHERE id = ?", [id]);
  return rows[0] ?? null;
}

export async function findAccountByPhone(phone: string) {
  const [rows] = await pool.query<Account[]>("SELECT * FROM accounts WHERE whatsapp_phone = ? AND active = 1 LIMIT 1", [
    phone,
  ]);
  return rows[0] ?? null;
}

// Só chamar depois de validar o cadastro (taxpayerProfile(...).missingData)
export const issuerOf = (a: Account): Issuer => ({
  accountId: a.id,
  name: a.name,
  document: a.document,
  legalType: a.legal_type,
  municipalRegistration: a.municipal_registration,
  municipalityCode: a.municipality_code!,
});
