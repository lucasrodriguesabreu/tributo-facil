import { SignedXml } from "xml-crypto";
import type { Certificate } from "./certificate.js";
import type { IssueInput, Issuer } from "./provider.js";

const NS = "http://www.sped.fazenda.gov.br/nfse";
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const SIGNATURE_ALGORITHM = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const DIGEST_ALGORITHM = "http://www.w3.org/2001/04/xmlenc#sha256";

const SERIE = 1;
// opSimpNac: 1 não optante, 2 MEI, 3 ME/EPP
const SIMPLES_OPTION = { CPF: 1, MEI: 2, ME: 3 } as const;

const escapeXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

const doc = (value: string) => (value.length === 11 ? `<CPF>${value}</CPF>` : `<CNPJ>${value}</CNPJ>`);

// Id da DPS: "DPS" + cLocEmi(7) + tpInsc(1) + inscrição(14) + série(5) + nDPS(15)
export function dpsId(issuer: Issuer, nDps: number) {
  if (!issuer.municipalityCode) throw new Error("Cadastro do emitente sem código do município (IBGE)");
  const tpInsc = issuer.document.length === 11 ? "1" : "2";
  return `DPS${issuer.municipalityCode}${tpInsc}${issuer.document.padStart(14, "0")}${String(SERIE).padStart(5, "0")}${String(nDps).padStart(15, "0")}`;
}

// Horário de Brasília (UTC-3, sem horário de verão desde 2019)
function brasiliaTime(date: Date) {
  const local = new Date(date.getTime() - 3 * 3_600_000).toISOString();
  return { dhEmi: `${local.slice(0, 19)}-03:00`, date: local.slice(0, 10) };
}

export function buildDpsXml(input: IssueInput, nDps: number, tpAmb: 1 | 2) {
  const { issuer } = input;
  if (!issuer.municipalityCode || !issuer.serviceCode) {
    throw new Error("Cadastro do emitente sem código do município (IBGE) ou código de tributação nacional");
  }

  // 1 min no passado evita rejeição por data de emissão futura com relógio adiantado
  const { dhEmi, date } = brasiliaTime(new Date(Date.now() - 60_000));
  const id = dpsId(issuer, nDps);
  const op = SIMPLES_OPTION[issuer.legalType];
  const regTrib =
    `<opSimpNac>${op}</opSimpNac>` +
    (op === 3 ? "<regApTribSN>1</regApTribSN>" : "") +
    `<regEspTrib>${issuer.legalType === "CPF" ? 5 : 0}</regEspTrib>`;

  const xml =
    `<DPS xmlns="${NS}" versao="1.01">` +
    `<infDPS Id="${id}">` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<dhEmi>${dhEmi}</dhEmi>` +
    `<verAplic>tributofacil-0.1</verAplic>` +
    `<serie>${SERIE}</serie>` +
    `<nDPS>${nDps}</nDPS>` +
    `<dCompet>${date}</dCompet>` +
    `<tpEmit>1</tpEmit>` +
    `<cLocEmi>${issuer.municipalityCode}</cLocEmi>` +
    `<prest>${doc(issuer.document)}${issuer.municipalRegistration ? `<IM>${escapeXml(issuer.municipalRegistration)}</IM>` : ""}<regTrib>${regTrib}</regTrib></prest>` +
    `<toma>${doc(input.customerDocument)}<xNome>${escapeXml(input.customerName)}</xNome></toma>` +
    `<serv>` +
    `<locPrest><cLocPrestacao>${issuer.municipalityCode}</cLocPrestacao></locPrest>` +
    `<cServ><cTribNac>${issuer.serviceCode}</cTribNac><xDescServ>${escapeXml(input.serviceDescription)}</xDescServ></cServ>` +
    `</serv>` +
    `<valores>` +
    `<vServPrest><vServ>${(input.amountCents / 100).toFixed(2)}</vServ></vServPrest>` +
    `<trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><totTrib><indTotTrib>0</indTotTrib></totTrib></trib>` +
    `</valores>` +
    `</infDPS></DPS>`;

  return { xml, id };
}

export function signDpsXml(xml: string, id: string, cert: Certificate) {
  const sig = new SignedXml({
    privateKey: cert.keyPem,
    publicCert: cert.certPem,
    signatureAlgorithm: SIGNATURE_ALGORITHM,
    canonicalizationAlgorithm: C14N,
  });
  sig.addReference({
    xpath: "//*[local-name(.)='infDPS']",
    uri: `#${id}`,
    transforms: [ENVELOPED, C14N],
    digestAlgorithm: DIGEST_ALGORITHM,
  });
  sig.computeSignature(xml, { location: { reference: "//*[local-name(.)='infDPS']", action: "after" } });
  return sig.getSignedXml();
}
