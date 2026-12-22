import { pool } from "./pool.js";

await pool.query(
  `INSERT IGNORE INTO accounts (name, legal_type, document, municipality_code, service_code, whatsapp_phone)
   VALUES ('Cliente Exemplo MEI', 'MEI', '12345678000195', '4314902', '010701', '5551999999999')`,
);
console.log("seed aplicado");
await pool.end();
