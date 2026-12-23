import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { taxpayerProfile, TaxpayerNotSupportedError } from "../src/modules/taxpayers/index.ts";
import { transition } from "../src/modules/invoices/states.ts";

test("só MEI está habilitado nesta versão", () => {
  assert.equal(taxpayerProfile("MEI").enabled, true);
  assert.equal(taxpayerProfile("ME").enabled, false);
  assert.equal(taxpayerProfile("CPF").enabled, false);
});

test("MEI: regime e tributação do ISS", () => {
  const mei = taxpayerProfile("MEI");
  assert.deepEqual(mei.regime(), { opSimpNac: 2, regEspTrib: 0 });
  assert.deepEqual(mei.issTaxation(), { tribISSQN: 1, tpRetISSQN: 1 });
  assert.equal(mei.annualLimitRule, "mei.annual_limit_cents");
});

test("ME e CPF ainda não têm tributação implementada", () => {
  assert.throws(() => taxpayerProfile("ME").issTaxation());
  assert.throws(() => taxpayerProfile("CPF").issTaxation());
  assert.match(new TaxpayerNotSupportedError(taxpayerProfile("ME")).message, /ME e EPP/);
  assert.equal(taxpayerProfile("ME").annualLimitRule, null);
});

test("cadastro incompleto lista as pendências", () => {
  const mei = taxpayerProfile("MEI");
  assert.deepEqual(mei.missingData({ name: "A", document: "12345678000195", municipalityCode: "4314902" }), []);
  const missing = mei.missingData({ name: "A", document: "123", municipalityCode: null });
  assert.equal(missing.length, 2);
});

test("transições inválidas da nota são recusadas antes de tocar o banco", async () => {
  await assert.rejects(transition(1, "ISSUED", "QUEUED", {}, { type: "x" }), /Transição inválida/);
  await assert.rejects(transition(1, "DISCARDED", "DRAFT", {}, { type: "x" }), /Transição inválida/);
  await assert.rejects(transition(1, "QUEUED", "ISSUED", {}, { type: "x" }), /Transição inválida/);
  await assert.rejects(transition(1, "QUEUED", "SENT", { sql_injection: 1 }, { type: "x" }), /não alterável/);
});
