import { createHmac, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { env } from "../../config/env.js";
import { pool } from "../../db/pool.js";
import { findAccountByPhone } from "../accounts/repository.js";
import { sendText } from "./client.js";
import { handleInbound, type InboundMessage } from "./conversation.js";

export const whatsappRouter = Router();

// Verificação do webhook exigida pela Meta
whatsappRouter.get("/webhook", (req, res) => {
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
  if (mode === "subscribe" && token === env.WHATSAPP_VERIFY_TOKEN) {
    res.status(200).send(String(challenge));
    return;
  }
  res.sendStatus(403);
});

function validSignature(raw: Buffer, header: string | undefined) {
  if (!env.WHATSAPP_APP_SECRET) return env.WHATSAPP_DRY_RUN; // sem segredo só é aceitável em dev
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", env.WHATSAPP_APP_SECRET).update(raw).digest();
  const received = Buffer.from(header.slice(7), "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

whatsappRouter.post("/webhook", express.raw({ type: "application/json", limit: "1mb" }), (req, res) => {
  const raw = req.body as Buffer;
  if (!validSignature(raw, req.header("x-hub-signature-256"))) {
    res.sendStatus(401);
    return;
  }
  // Responde rápido; o processamento segue em segundo plano
  res.sendStatus(200);

  let payload: any;
  try {
    payload = JSON.parse(raw.toString("utf8"));
  } catch {
    return;
  }

  const messages: InboundMessage[] =
    payload?.entry?.flatMap((e: any) => e.changes?.flatMap((c: any) => c.value?.messages ?? []) ?? []) ?? [];

  for (const msg of messages) {
    handleMessage(msg).catch((err) => console.error("erro ao processar mensagem", err));
  }
});

async function handleMessage(msg: InboundMessage) {
  const [result] = await pool.query<any>(
    "INSERT IGNORE INTO whatsapp_messages (wa_message_id, direction, phone, body) VALUES (?, 'IN', ?, ?)",
    [msg.id, msg.from, msg.text?.body ?? (msg.interactive?.button_reply ? `[botão] ${msg.interactive.button_reply.id}` : `[${msg.type}]`)],
  );
  if (result.affectedRows === 0) return; // reentrega do webhook

  const account = await findAccountByPhone(msg.from);
  if (!account) {
    await sendText(msg.from, "Este número não está cadastrado. Fale com o seu contador para ativar o serviço.");
    return;
  }

  await handleInbound(msg, account);
}
