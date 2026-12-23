import { brasiliaTime } from "../../lib/dates.js";
import { brDate, brl } from "../../lib/format.js";
import { DomainError } from "../../lib/errors.js";
import type { Account } from "../accounts/repository.js";
import { findAccountServiceByName, listAccountServices } from "../catalog/service.js";
import { confirmInvoice, createInvoice, discardInvoice } from "../invoices/commands.js";
import { findInvoice, type Invoice } from "../invoices/states.js";
import { processInvoice } from "../invoices/worker.js";
import { findSale, limitStatus, registerSale } from "../sales/service.js";
import { sendButtons, sendText } from "./client.js";
import { HELP_TEMPLATE, normalizeText, parseInvoiceMessage, parseSaleMessage } from "./parser.js";

export interface InboundMessage {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  interactive?: { button_reply?: { id: string; title: string } };
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const cents = (n: number) => brl(Number(n));

export async function handleInbound(msg: InboundMessage, account: Account) {
  if (msg.type === "interactive" && msg.interactive?.button_reply) {
    return handleButton(account, msg.interactive.button_reply.id);
  }
  if (msg.type !== "text" || !msg.text) {
    await sendText(msg.from, `Por enquanto só entendo mensagens de texto.\n\n${HELP_TEMPLATE}`);
    return;
  }

  const text = msg.text.body;
  const word = normalizeText(text);
  if (["oi", "ola", "ajuda", "menu", "help"].includes(word)) return sendText(account.whatsapp_phone, HELP_TEMPLATE);
  if (word === "limite") return sendLimit(account);
  if (word.startsWith("venda ")) return handleSale(account, text);

  const parsed = parseInvoiceMessage(text);
  if (!parsed.ok) {
    await sendText(account.whatsapp_phone, `Não consegui entender os dados:\n- ${parsed.errors.join("\n- ")}\n\n${HELP_TEMPLATE}`);
    return;
  }

  try {
    const today = brasiliaTime().date;
    let serviceId: number | undefined;
    if (parsed.data.serviceName) {
      const service = await findAccountServiceByName(account.id, parsed.data.serviceName, today);
      if (!service?.id) {
        const names = (await listAccountServices(account.id, today)).map((s) => s.popular_name);
        await sendText(account.whatsapp_phone, `Não encontrei esse serviço.${names.length ? ` Seus serviços: ${names.join(", ")}.` : ""}`);
        return;
      }
      serviceId = service.id;
    }

    const { invoice } = await createInvoice({
      account,
      // O id da mensagem da Meta é único: reentrega do webhook devolve o mesmo rascunho
      idempotencyKey: `wa-${msg.id}`,
      origin: "WHATSAPP",
      serviceId,
      customerDocument: parsed.data.customerDocument,
      customerName: parsed.data.customerName,
      amountCents: parsed.data.amountCents,
      serviceDate: parsed.data.serviceDate,
      description: parsed.data.serviceDescription,
      saleId: parsed.data.saleId,
    });
    await sendSummary(account, invoice);
  } catch (err) {
    await replyDomainError(account, err);
  }
}

async function replyDomainError(account: Account, err: unknown) {
  if (err instanceof DomainError) {
    await sendText(account.whatsapp_phone, err.message);
    return;
  }
  throw err;
}

async function sendSummary(account: Account, invoice: Invoice) {
  const lines = [
    "Confira a nota:",
    `Serviço: ${invoice.service_description}`,
    `Cliente: ${invoice.customer_name} (${invoice.customer_document})`,
    `Valor: ${cents(invoice.amount_cents)}`,
    `Data: ${invoice.service_date ? brDate(invoice.service_date) : "hoje"}`,
  ];
  // O hash amarra a confirmação a esta versão do resumo
  await sendButtons(account.whatsapp_phone, lines.join("\n"), [
    { id: `emit:${invoice.id}:${invoice.summary_hash}`, title: "Emitir" },
    { id: `fix:${invoice.id}`, title: "Corrigir" },
    { id: `cancel:${invoice.id}`, title: "Cancelar" },
  ]);
}

function correctionTemplate(invoice: Invoice) {
  const amount = (Number(invoice.amount_cents) / 100).toFixed(2).replace(".", ",");
  return [
    `Tomador: ${invoice.customer_name}`,
    `Documento: ${invoice.customer_document}`,
    `Valor: ${amount}`,
    `Descrição: ${invoice.service_description}`,
  ].join("\n");
}

async function handleButton(account: Account, buttonId: string) {
  const [action, rawId, hash] = buttonId.split(":");
  const id = Number(rawId);
  if (!action || !Number.isInteger(id)) return;
  const phone = account.whatsapp_phone;

  try {
    switch (action) {
      case "emit": {
        const invoice = await confirmInvoice(account.id, id, { userId: null, summaryHash: hash });
        await sendText(phone, "Enviando. Aviso quando for autorizada.");
        if (invoice.status === "QUEUED") {
          processInvoice(invoice.id).catch((err) => console.error(`erro ao processar a nota ${invoice.id}`, err));
        }
        return;
      }
      case "fix": {
        const invoice = await findInvoice(id, account.id);
        if (!invoice) return;
        await discardInvoice(account.id, id);
        await sendText(phone, `Certo. Envie os dados corrigidos:\n\n${correctionTemplate(invoice)}`);
        return;
      }
      case "cancel":
        await discardInvoice(account.id, id);
        await sendText(phone, "Nota descartada.");
        return;
      case "sale_no":
        await sendText(phone, "Certo, a venda ficou registrada sem nota.");
        return;
      case "sale_invoice": {
        const sale = await findSale(account.id, id);
        if (!sale) {
          await sendText(phone, "Não encontrei essa venda.");
          return;
        }
        const amount = (Number(sale.amount_cents) / 100).toFixed(2).replace(".", ",");
        await sendText(
          phone,
          `Envie os dados do tomador:\n\nTomador: \nDocumento: \nValor: ${amount}\nDescrição: ${sale.description}\nReferência: V${sale.id}`,
        );
        return;
      }
    }
  } catch (err) {
    if (err instanceof DomainError && err.code === "summary_changed") {
      const invoice = await findInvoice(id, account.id);
      if (invoice) {
        await sendText(phone, err.message);
        await sendSummary(account, invoice);
      }
      return;
    }
    await replyDomainError(account, err);
  }
}

async function handleSale(account: Account, text: string) {
  const sale = parseSaleMessage(text);
  if (!sale) {
    await sendText(account.whatsapp_phone, "Não entendi a venda. Exemplo: venda unha da Carla 45");
    return;
  }
  try {
    const { id, limit } = await registerSale(account, sale);
    const month = MONTHS[Number(brasiliaTime().date.slice(5, 7)) - 1];
    const lines = [`Venda registrada: ${cents(sale.amountCents)}.`];
    if (limit) {
      lines.push(`${month![0]!.toUpperCase()}${month!.slice(1)}: ${brl(limit.month_cents)}.`);
      lines.push(`Ano: ${brl(limit.used_cents)} (${limit.percent}% do limite).`);
    }
    lines.push("O cliente pediu nota?");
    await sendButtons(account.whatsapp_phone, lines.join("\n"), [
      { id: `sale_no:${id}`, title: "Não" },
      { id: `sale_invoice:${id}`, title: "Sim, emitir" },
    ]);
  } catch (err) {
    await replyDomainError(account, err);
  }
}

async function sendLimit(account: Account) {
  const limit = await limitStatus(account);
  if (!limit) {
    await sendText(account.whatsapp_phone, "Seu tipo de cadastro não tem limite anual a acompanhar.");
    return;
  }
  await sendText(
    account.whatsapp_phone,
    `Faturamento de ${limit.year}: ${brl(limit.used_cents)} de ${brl(limit.limit_cents)} (${limit.percent}%).\nRestam ${brl(limit.remaining_cents)}.`,
  );
}
