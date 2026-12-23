import type { RowDataPacket } from "mysql2";
import { pool } from "./pool.js";

await pool.query(
  `INSERT IGNORE INTO accounts (name, legal_type, document, municipality_code, service_code, whatsapp_phone)
   VALUES ('Cliente Exemplo MEI', 'MEI', '12345678000195', '4314902', '010701', '5551999999999')`,
);

// Serviço de exemplo para desenvolvimento; a tabela real é definida e validada pelo contador
const [existing] = await pool.query<RowDataPacket[]>("SELECT id FROM services WHERE popular_name = 'Suporte técnico de informática'");
if (!existing[0]) {
  await pool.query(
    `INSERT INTO services (popular_name, c_trib_nac, default_description, notes, valid_from)
     VALUES ('Suporte técnico de informática', '010701', 'Suporte técnico em informática', 'EXEMPLO DE DESENVOLVIMENTO: validar com o contador', '2000-01-01')`,
  );
}
await pool.query(
  `INSERT IGNORE INTO account_services (account_id, service_id)
   SELECT a.id, s.id FROM accounts a JOIN services s ON s.popular_name = 'Suporte técnico de informática'
   WHERE a.document = '12345678000195'`,
);
console.log("seed aplicado");
await pool.end();
