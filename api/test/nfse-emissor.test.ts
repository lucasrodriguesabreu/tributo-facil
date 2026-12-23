import "./setup.ts";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { testCertificate } from "./helpers.ts";

// O servidor de teste usa certificado autoassinado
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const cert = testCertificate();
let server: Server;
let emissor: import("../src/modules/fiscal/types.ts").EmissorFiscal;

// Cada teste programa a próxima resposta e inspeciona o último pedido
let next: { status: number; body?: unknown } = { status: 200 };
const seen: { method: string; url: string; body: string; peerCn?: string }[] = [];

const nfseGz = (n: string) => gzipSync(`<NFSe><infNFSe><nNFSe>${n}</nNFSe></infNFSe></NFSe>`).toString("base64");

before(async () => {
  server = createServer({ key: cert.keyPem, cert: cert.certPem, requestCert: true, rejectUnauthorized: false }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const peer = (req.socket as import("node:tls").TLSSocket).getPeerCertificate();
      seen.push({ method: req.method!, url: req.url!, body: Buffer.concat(chunks).toString(), peerCn: peer?.subject?.CN });
      if (req.method === "HEAD") {
        res.writeHead(next.status).end();
        return;
      }
      res.writeHead(next.status, { "Content-Type": "application/json" });
      res.end(typeof next.body === "string" ? next.body : JSON.stringify(next.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NFSE_SEFIN_URL = `${base}/SefinNacional`;
  process.env.NFSE_ADN_URL = base;
  process.env.NFE_PROVIDER = "nfse_nacional";
  emissor = new (await import("../src/modules/fiscal/nfse-nacional/emissor.ts")).NfseNacionalEmissor();
});

after(() => server.close());

const dps = { dpsId: "DPS431490221234567800019500001000000000000001", xml: "<DPS>x</DPS>" };
const last = () => seen[seen.length - 1]!;

test("emissão autorizada: envia a DPS compactada com o certificado e lê a NFS-e", async () => {
  next = { status: 201, body: { chaveAcesso: "K".repeat(50), nfseXmlGZipB64: nfseGz("123") } };
  const result = await emissor.emitir(dps, cert);

  assert.equal(result.state, "authorized");
  assert.ok(result.state === "authorized" && result.number === "123" && result.accessKey === "K".repeat(50));
  assert.equal(last().method, "POST");
  assert.ok(last().url.endsWith("/SefinNacional/nfse"));
  assert.equal(gunzipSync(Buffer.from(JSON.parse(last().body).dpsXmlGZipB64, "base64")).toString(), dps.xml);
  assert.match(last().peerCn ?? "", /PLATAFORMA TESTE/);
});

test("rejeição E0718 vira mensagem amigável e sinaliza problema de autorização", async () => {
  next = { status: 400, body: { erro: [{ codigo: "E0718", descricao: "técnica" }] } };
  const result = await emissor.emitir(dps, cert);
  assert.ok(result.state === "rejected");
  assert.equal(result.code, "E0718");
  assert.equal(result.authorizationProblem, true);
  assert.match(result.message, /autorização na Receita venceu/);
});

test("rejeição comum mantém o código e a descrição da Sefin", async () => {
  next = { status: 422, body: { erros: [{ Codigo: "E0001", Descricao: "CNPJ inválido" }] } };
  const result = await emissor.emitir(dps, cert);
  assert.ok(result.state === "rejected" && !result.authorizationProblem);
  assert.equal(result.message, "E0001 CNPJ inválido");
});

test("5xx, 409 e resposta sem NFS-e são resultado desconhecido, nunca rejeição", async () => {
  for (const status of [500, 503, 409, 429]) {
    next = { status, body: {} };
    assert.equal((await emissor.emitir(dps, cert)).state, "unknown", `HTTP ${status}`);
  }
  next = { status: 200, body: {} };
  assert.equal((await emissor.emitir(dps, cert)).state, "unknown");
});

test("falha de rede é resultado desconhecido", async () => {
  const saved = process.env.NFSE_SEFIN_URL;
  const { NfseNacionalEmissor } = await import("../src/modules/fiscal/nfse-nacional/emissor.ts");
  const { nfseConfig } = await import("../src/modules/fiscal/nfse-nacional/http.ts");
  nfseConfig.sefin = "https://127.0.0.1:1/SefinNacional";
  try {
    assert.equal((await new NfseNacionalEmissor().emitir(dps, cert)).state, "unknown");
  } finally {
    nfseConfig.sefin = saved!;
  }
});

test("consulta da DPS: inexistente, existente e erro", async () => {
  next = { status: 404 };
  assert.equal((await emissor.consultar(dps.dpsId, cert)).state, "not_found");
  assert.equal(last().method, "HEAD");

  next = { status: 500 };
  assert.equal((await emissor.consultar(dps.dpsId, cert)).state, "error");
});

test("consulta da DPS existente recupera a chave e a nota", async () => {
  const key = "A".repeat(50);
  const answers = [{ status: 200 }, { status: 200, body: { chaveAcesso: key } }, { status: 200, body: { nfseXmlGZipB64: nfseGz("77") } }];
  // Um servidor por etapa não é necessário: reprograma a resposta a cada requisição
  const original = server.listeners("request")[0] as (...args: unknown[]) => void;
  server.removeAllListeners("request");
  let i = 0;
  server.on("request", (req, res) => {
    const a = answers[i++]!;
    res.writeHead(a.status, { "Content-Type": "application/json" });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify(a.body ?? {}));
  });
  try {
    const result = await emissor.consultar(dps.dpsId, cert);
    assert.ok(result.state === "found" && result.number === "77" && result.accessKey === key);
  } finally {
    server.removeAllListeners("request");
    server.on("request", original);
  }
});

test("cancelamento: evento e101101 assinado; sucesso e rejeição", async () => {
  const input = {
    issuer: { accountId: 1, name: "M", document: "12345678000195", legalType: "MEI" as const, municipalRegistration: null, municipalityCode: "4314902" },
    accessKey: "B".repeat(50),
    reasonCode: 1 as const,
    reason: "Erro no valor informado",
  };
  next = { status: 200, body: {} };
  assert.equal((await emissor.cancelar(input, cert)).state, "canceled");
  assert.ok(last().url.endsWith(`/nfse/${"B".repeat(50)}/eventos`));
  const xml = gunzipSync(Buffer.from(JSON.parse(last().body).pedidoRegistroEventoXmlGZipB64, "base64")).toString();
  assert.match(xml, /<e101101>/);
  assert.match(xml, /<chNFSe>B{50}<\/chNFSe>/);
  assert.match(xml, /<Signature/);

  next = { status: 400, body: { erro: [{ codigo: "E0840", descricao: "Prazo de cancelamento expirado" }] } };
  const rejected = await emissor.cancelar(input, cert);
  assert.ok(rejected.state === "rejected" && rejected.code === "E0840");

  next = { status: 503 };
  assert.equal((await emissor.cancelar(input, cert)).state, "unknown");
});

test("PDF do DANFSe", async () => {
  next = { status: 200, body: "%PDF-1.4 fake" };
  const pdf = await emissor.baixarPdf("C".repeat(50), cert);
  assert.ok(pdf.toString().startsWith("%PDF"));
  assert.ok(last().url.endsWith(`/danfse/${"C".repeat(50)}`));

  next = { status: 404 };
  await assert.rejects(emissor.baixarPdf("C".repeat(50), cert), /ADN HTTP 404/);
});
