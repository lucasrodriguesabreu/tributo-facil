import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import type { RowDataPacket } from "mysql2";
import { env } from "../config/env.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");

// multipleStatements só nesta conexão de migração, nunca no pool da aplicação
const conn = await mysql.createConnection({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  charset: "utf8mb4",
  multipleStatements: true,
});

await conn.query(
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(255) PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
);

const [rows] = await conn.query<RowDataPacket[]>("SELECT name FROM schema_migrations");
const applied = new Set(rows.map((r) => r.name as string));

const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();

for (const file of files) {
  if (applied.has(file)) continue;
  await conn.query(await readFile(path.join(dir, file), "utf8"));
  await conn.query("INSERT INTO schema_migrations (name) VALUES (?)", [file]);
  console.log(`migration aplicada: ${file}`);
}

await conn.end();
