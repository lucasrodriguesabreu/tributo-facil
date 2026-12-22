import { env } from "../../config/env.js";
import { pool } from "../../db/pool.js";

const GRAPH = "https://graph.facebook.com/v21.0";

async function logOutbound(phone: string, body: string) {
  await pool.query("INSERT INTO whatsapp_messages (direction, phone, body) VALUES ('OUT', ?, ?)", [
    phone,
    body,
  ]);
}

async function graph(path: string, init: RequestInit) {
  const res = await fetch(`${GRAPH}/${env.WHATSAPP_PHONE_NUMBER_ID}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, ...init.headers },
  });
  if (!res.ok) throw new Error(`WhatsApp API ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id?: string };
}

export async function sendText(to: string, text: string) {
  await logOutbound(to, text);
  if (env.WHATSAPP_DRY_RUN) {
    console.log(`[whatsapp dry-run] -> ${to}: ${text}`);
    return;
  }
  await graph("messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
  });
}

export async function sendPdf(to: string, pdf: Buffer, filename: string, caption: string) {
  await logOutbound(to, `[documento] ${filename}`);
  if (env.WHATSAPP_DRY_RUN) {
    console.log(`[whatsapp dry-run] -> ${to}: documento ${filename} (${pdf.length} bytes)`);
    return;
  }

  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), filename);
  const media = await graph("media", { method: "POST", body: form });

  await graph("messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "document",
      document: { id: media.id, filename, caption },
    }),
  });
}
