import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SignedXml } from "xml-crypto";
import { buildDpsXml, dpsId, prepareDps } from "../src/modules/fiscal/nfse-nacional/dps.ts";
import type { DpsInput } from "../src/modules/fiscal/types.ts";
import { testCertificate } from "./helpers.ts";

const input = (over: Partial<DpsInput> = {}): DpsInput => ({
  issuer: {
    accountId: 1,
    name: "Cliente MEI",
    document: "12345678000195",
    legalType: "MEI",
    municipalRegistration: null,
    municipalityCode: "4314902",
  },
  nDps: 7,
  customerName: "Padaria Sol & Cia",
  customerDocument: "11222333000181",
  cTribNac: "010701",
  nbs: null,
  serviceDescription: "Suporte <técnico>",
  amountCents: 35000,
  serviceDate: "2026-12-22",
  ibsCbs: null,
  ...over,
});

test("Id da DPS tem 45 caracteres", () => {
  const id = dpsId(input().issuer, 7);
  assert.equal(id, "DPS431490221234567800019500001000000000000007");
  assert.equal(id.length, 45);
});

test("DPS do MEI: optante MEI, sem regApTribSN, ISS sem retenção e valores em reais", () => {
  const { xml } = buildDpsXml(input(), 2);
  assert.match(xml, /<opSimpNac>2<\/opSimpNac><regEspTrib>0<\/regEspTrib>/);
  assert.ok(!xml.includes("regApTribSN"));
  assert.match(xml, /<tribISSQN>1<\/tribISSQN><tpRetISSQN>1<\/tpRetISSQN>/);
  assert.match(xml, /<vServ>350\.00<\/vServ>/);
  assert.match(xml, /<nDPS>7<\/nDPS>/);
  assert.match(xml, /<dCompet>2026-12-22<\/dCompet>/);
  assert.match(xml, /<tpAmb>2<\/tpAmb>/);
  assert.match(xml, /Padaria Sol &amp; Cia/);
  assert.match(xml, /Suporte &lt;técnico&gt;/);
  assert.ok(!xml.includes("IBSCBS"));
});

test("DPS inclui NBS e o grupo CBS/IBS quando a regra exige", () => {
  const { xml } = buildDpsXml(
    input({
      nbs: "115090000",
      ibsCbs: { finNFSe: "0", indFinal: "0", cIndOp: "100301", CST: "000", cClassTrib: "000001" },
    }),
    1,
  );
  assert.match(xml, /<cNBS>115090000<\/cNBS>/);
  assert.match(xml, /<IBSCBS><finNFSe>0<\/finNFSe>.*<CST>000<\/CST><cClassTrib>000001<\/cClassTrib>/);
  assert.match(xml, /<tpAmb>1<\/tpAmb>/);
});

test("DPS assinada tem assinatura válida sobre infDPS", () => {
  const cert = testCertificate();
  const { xml, dpsId: id } = prepareDps(input(), 2, cert);
  assert.match(xml, /<Signature/);

  const signature = /<Signature[\s\S]*?<\/Signature>/.exec(xml)![0];
  const verifier = new SignedXml({ publicCert: cert.certPem });
  verifier.loadSignature(signature);
  assert.ok(verifier.checkSignature(xml), "assinatura inválida");
  assert.ok(xml.includes(`Id="${id}"`));
});

test("ME e CPF não geram DPS enquanto a tributação não existir", () => {
  assert.throws(() => buildDpsXml(input({ issuer: { ...input().issuer, legalType: "ME" } }), 2));
});
