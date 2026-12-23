import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { env } from "./config/env.js";
import { accountsRouter } from "./modules/accounts/routes.js";
import { adminRouter } from "./modules/admin/routes.js";
import { authRouter } from "./modules/auth/routes.js";
import { purgeExpiredSessions } from "./modules/auth/sessions.js";
import { clientRouter } from "./modules/client/routes.js";
import { invoicesRouter } from "./modules/invoices/routes.js";
import { reconcilePendingInvoices } from "./modules/invoices/service.js";
import { whatsappRouter } from "./modules/whatsapp/webhook.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Build do painel web (web/dist), servido pelo mesmo processo/origem da API
// em produção para evitar CORS e simplificar o deploy em hospedagem compartilhada.
const webDist = path.join(__dirname, "../../web/dist");

const app = express();
app.disable("x-powered-by");

// O webhook usa body bruto para validar a assinatura, então vem antes do express.json
app.use("/whatsapp", whatsappRouter);

app.use(express.json());
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});
app.use("/api/auth", authRouter);
app.use("/api/client", clientRouter);
app.use("/api/admin", adminRouter);
app.use("/api/accounts", accountsRouter);
app.use("/api/invoices", invoicesRouter);

app.use(express.static(webDist));
// Fallback de SPA: qualquer rota que não seja /api, /whatsapp ou /health
// devolve o index.html para o React Router cuidar da navegação no cliente.
app.get(/^(?!\/api|\/whatsapp|\/health).*/, (_req, res, next) => {
  res.sendFile(path.join(webDist, "index.html"), (err) => {
    if (err) next(err);
  });
});

app.listen(env.PORT, () => {
  console.log(`API em http://localhost:${env.PORT}`);
});

setInterval(() => {
  reconcilePendingInvoices().catch((err) => console.error("erro no reconciliador", err));
}, 60_000);

setInterval(() => {
  purgeExpiredSessions().catch((err) => console.error("erro ao limpar sessões", err));
}, 3_600_000);
