import type { Certificate } from "../certificates.js";
import { brasiliaTime } from "../../../lib/dates.js";
import { taxpayerProfile } from "../../taxpayers/index.js";
import type { DpsInput, Issuer, PreparedDps } from "../types.js";
import { escapeXml, signElement } from "./sign.js";

export const NFSE_NAMESPACE = "http://www.sped.fazenda.gov.br/nfse";
const SERIE = 1;

const doc = (value: string) => (value.length === 11 ? `<CPF>${value}</CPF>` : `<CNPJ>${value}</CNPJ>`);

// Id da DPS: "DPS" + cLocEmi(7) + tpInsc(1) + inscrição(14) + série(5) + nDPS(15)
export function dpsId(issuer: Pick<Issuer, "municipalityCode" | "document">, nDps: number) {
  const tpInsc = issuer.document.length === 11 ? "1" : "2";
  return `DPS${issuer.municipalityCode}${tpInsc}${issuer.document.padStart(14, "0")}${String(SERIE).padStart(5, "0")}${String(nDps).padStart(15, "0")}`;
}

export function buildDpsXml(input: DpsInput, tpAmb: 1 | 2) {
  const { issuer } = input;
  const profile = taxpayerProfile(issuer.legalType);
  const regime = profile.regime();
  const iss = profile.issTaxation();

  // 1 min no passado evita rejeição por data de emissão futura com relógio adiantado
  const { dateTime: dhEmi } = brasiliaTime(new Date(Date.now() - 60_000));
  const id = dpsId(issuer, input.nDps);

  const regTrib =
    `<opSimpNac>${regime.opSimpNac}</opSimpNac>` +
    (regime.regApTribSN ? `<regApTribSN>${regime.regApTribSN}</regApTribSN>` : "") +
    `<regEspTrib>${regime.regEspTrib}</regEspTrib>`;

  const ibsCbs = input.ibsCbs
    ? `<IBSCBS>` +
      `<finNFSe>${escapeXml(input.ibsCbs.finNFSe)}</finNFSe>` +
      `<indFinal>${escapeXml(input.ibsCbs.indFinal)}</indFinal>` +
      `<cIndOp>${escapeXml(input.ibsCbs.cIndOp)}</cIndOp>` +
      (input.ibsCbs.indDest ? `<indDest>${escapeXml(input.ibsCbs.indDest)}</indDest>` : "") +
      `<valores><trib><gIBSCBS><CST>${escapeXml(input.ibsCbs.CST)}</CST><cClassTrib>${escapeXml(input.ibsCbs.cClassTrib)}</cClassTrib></gIBSCBS></trib></valores>` +
      `</IBSCBS>`
    : "";

  const xml =
    `<DPS xmlns="${NFSE_NAMESPACE}" versao="1.01">` +
    `<infDPS Id="${id}">` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<dhEmi>${dhEmi}</dhEmi>` +
    `<verAplic>tributofacil-0.2</verAplic>` +
    `<serie>${SERIE}</serie>` +
    `<nDPS>${input.nDps}</nDPS>` +
    `<dCompet>${input.serviceDate}</dCompet>` +
    `<tpEmit>1</tpEmit>` +
    `<cLocEmi>${issuer.municipalityCode}</cLocEmi>` +
    `<prest>${doc(issuer.document)}${issuer.municipalRegistration ? `<IM>${escapeXml(issuer.municipalRegistration)}</IM>` : ""}<regTrib>${regTrib}</regTrib></prest>` +
    `<toma>${doc(input.customerDocument)}<xNome>${escapeXml(input.customerName)}</xNome></toma>` +
    `<serv>` +
    `<locPrest><cLocPrestacao>${issuer.municipalityCode}</cLocPrestacao></locPrest>` +
    `<cServ><cTribNac>${input.cTribNac}</cTribNac><xDescServ>${escapeXml(input.serviceDescription)}</xDescServ>${input.nbs ? `<cNBS>${input.nbs}</cNBS>` : ""}</cServ>` +
    `</serv>` +
    `<valores>` +
    `<vServPrest><vServ>${(input.amountCents / 100).toFixed(2)}</vServ></vServPrest>` +
    `<trib><tribMun><tribISSQN>${iss.tribISSQN}</tribISSQN><tpRetISSQN>${iss.tpRetISSQN}</tpRetISSQN></tribMun><totTrib><indTotTrib>0</indTotTrib></totTrib></trib>` +
    `</valores>` +
    ibsCbs +
    `</infDPS></DPS>`;

  return { xml, id };
}

export function prepareDps(input: DpsInput, tpAmb: 1 | 2, cert: Certificate): PreparedDps {
  const { xml, id } = buildDpsXml(input, tpAmb);
  return { dpsId: id, xml: signElement(xml, "infDPS", id, cert) };
}
