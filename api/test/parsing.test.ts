import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidCnpj, isValidCpf, isValidDocument } from "../src/lib/documents.ts";
import { isIsoDate } from "../src/lib/dates.ts";
import { parseAmountToCents, parseInvoiceMessage, parseSaleMessage } from "../src/modules/whatsapp/parser.ts";

test("CPF e CNPJ: dígitos verificadores", () => {
  assert.ok(isValidCpf("11144477735"));
  assert.ok(!isValidCpf("11144477736"));
  assert.ok(!isValidCpf("11111111111"));
  assert.ok(isValidCnpj("11222333000181"));
  assert.ok(!isValidCnpj("11222333000182"));
  assert.ok(isValidDocument("11144477735") && isValidDocument("11222333000181"));
  assert.ok(!isValidDocument("123"));
});

test("datas ISO", () => {
  assert.ok(isIsoDate("2026-12-22"));
  assert.ok(!isIsoDate("2026-02-30"));
  assert.ok(!isIsoDate("22/12/2026"));
});

test("valores em reais viram centavos", () => {
  assert.equal(parseAmountToCents("350"), 35000);
  assert.equal(parseAmountToCents("R$ 1.500,50"), 150050);
  assert.equal(parseAmountToCents("45.50"), 4550);
  assert.equal(parseAmountToCents("1.500"), 150000);
  assert.equal(parseAmountToCents("0"), null);
  assert.equal(parseAmountToCents("abc"), null);
});

test("mensagem de nota completa", () => {
  const parsed = parseInvoiceMessage(
    "Tomador: Padaria Sol\nDocumento: 11.222.333/0001-81\nValor: 350,00\nServiço: Ar-condicionado\nData: 22/12/2026\nReferência: V12",
  );
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data, {
    customerName: "Padaria Sol",
    customerDocument: "11222333000181",
    amountCents: 35000,
    serviceName: "Ar-condicionado",
    serviceDescription: undefined,
    serviceDate: "2026-12-22",
    saleId: 12,
  });
});

test("mensagem com tomador conhecido só precisa de documento e valor", () => {
  const parsed = parseInvoiceMessage("Documento: 11222333000181\nValor: 100");
  assert.ok(parsed.ok && parsed.data.customerName === undefined);
});

test("mensagem inválida lista os erros", () => {
  const parsed = parseInvoiceMessage("Documento: 123\nValor: abc\nData: ontem");
  assert.ok(!parsed.ok);
  assert.equal(parsed.errors.length, 3);
});

test("registro de venda", () => {
  assert.deepEqual(parseSaleMessage("venda unha da Carla 45"), { description: "unha da Carla", amountCents: 4500 });
  assert.deepEqual(parseSaleMessage("Venda corte R$ 1.200,50"), { description: "corte", amountCents: 120050 });
  assert.equal(parseSaleMessage("venda 45"), null);
});
