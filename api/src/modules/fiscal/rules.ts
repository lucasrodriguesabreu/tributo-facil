import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";

// Regras fiscais com data de vigência (limites, obrigatoriedade de campos novos etc.).
// Datas, limites e códigos nunca ficam como constantes no código: veja a tabela fiscal_rules.
export async function getRule<T>(key: string, date: string): Promise<T | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT value FROM fiscal_rules
     WHERE rule_key = ? AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)
     ORDER BY valid_from DESC LIMIT 1`,
    [key, date, date],
  );
  return (rows[0]?.value as T | undefined) ?? null;
}

import type { IbsCbsParams } from "./types.js";

export interface IbsCbsRule {
  required: boolean;
  // Valores do grupo IBSCBS da DPS, definidos pelo contador; sem eles a emissão é bloqueada quando required
  params: IbsCbsParams | null;
}

export const ibsCbsRule = (date: string) => getRule<IbsCbsRule>("nfse.ibscbs", date);

export async function annualLimitCents(ruleKey: string, date: string) {
  const rule = await getRule<{ cents: number }>(ruleKey, date);
  return rule?.cents ?? null;
}
