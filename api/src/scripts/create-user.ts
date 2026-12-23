import { parseArgs } from "node:util";
import type { RowDataPacket } from "mysql2";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { hashPassword } from "../modules/auth/password.js";

const USAGE = `Uso:
  npm --prefix api run user:create -- --role admin  --email EMAIL --name NOME --password SENHA
  npm --prefix api run user:create -- --role client --email EMAIL --name NOME --password SENHA --account-document DOCUMENTO

Opções:
  --role                admin | client
  --account-id          (client) id do cliente em accounts
  --account-document    (client) CPF/CNPJ do cliente em accounts (alternativa ao id)
  --password            ou use a variável USER_PASSWORD para não deixar a senha no histórico do shell
Se o e-mail já existir, nome, papel, vínculo e senha são atualizados.`;

const { values } = parseArgs({
  options: {
    role: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
    password: { type: "string" },
    "account-id": { type: "string" },
    "account-document": { type: "string" },
  },
});

const parsed = z
  .object({
    role: z.enum(["admin", "client"]),
    email: z.string().trim().toLowerCase().pipe(z.email()),
    name: z.string().trim().min(2).max(160),
    password: z.string().min(8, "a senha precisa ter ao menos 8 caracteres"),
  })
  .safeParse({ ...values, password: values.password ?? process.env.USER_PASSWORD });

if (!parsed.success) {
  console.error(z.prettifyError(parsed.error));
  console.error(`\n${USAGE}`);
  process.exit(1);
}
const { role, email, name, password } = parsed.data;

let accountId: number | null = null;
if (role === "client") {
  const document = values["account-document"]?.replace(/\D/g, "");
  const id = values["account-id"];
  if (!id && !document) {
    console.error(`Cliente precisa de --account-id ou --account-document.\n\n${USAGE}`);
    process.exit(1);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    id ? "SELECT id FROM accounts WHERE id = ?" : "SELECT id FROM accounts WHERE document = ?",
    [id ?? document],
  );
  if (!rows[0]) {
    console.error("Cliente (accounts) não encontrado.");
    process.exit(1);
  }
  accountId = rows[0].id as number;
}

await pool.query(
  `INSERT INTO users (email, name, password_hash, role, account_id)
   VALUES (?, ?, ?, ?, ?)
   ON DUPLICATE KEY UPDATE name = VALUES(name), password_hash = VALUES(password_hash),
     role = VALUES(role), account_id = VALUES(account_id), active = 1`,
  [email, name, await hashPassword(password), role.toUpperCase(), accountId],
);
// Troca de senha encerra as sessões abertas desse usuário
await pool.query("DELETE FROM user_sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)", [email]);

console.log(`usuário ${role} salvo: ${email}`);
await pool.end();
