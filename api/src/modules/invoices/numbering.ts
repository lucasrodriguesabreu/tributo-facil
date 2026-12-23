import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";

// Número sequencial da DPS por empresa. O incremento é atômico (LAST_INSERT_ID por conexão),
// então duas emissões simultâneas nunca recebem o mesmo número.
export async function allocateDpsNumber(accountId: number): Promise<number> {
  const conn = await pool.getConnection();
  try {
    await conn.query("UPDATE accounts SET dps_counter = LAST_INSERT_ID(dps_counter + 1) WHERE id = ?", [accountId]);
    const [rows] = await conn.query<RowDataPacket[]>("SELECT LAST_INSERT_ID() AS n");
    return Number(rows[0]!.n);
  } finally {
    conn.release();
  }
}
