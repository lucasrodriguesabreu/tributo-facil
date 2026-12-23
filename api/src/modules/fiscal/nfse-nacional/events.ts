import type { Certificate } from "../certificates.js";
import { brasiliaTime } from "../../../lib/dates.js";
import type { CancelInput } from "../types.js";
import { NFSE_NAMESPACE } from "./dps.js";
import { escapeXml, signElement } from "./sign.js";

export const CANCEL_EVENT_TYPE = "101101";

// Pedido de registro de evento de cancelamento (e101101), assinado como a DPS
export function buildCancelEvent(input: CancelInput, tpAmb: 1 | 2, cert: Certificate) {
  const { issuer } = input;
  const id = `PRE${input.accessKey}${CANCEL_EVENT_TYPE}`;
  const author = issuer.document.length === 11 ? `<CPFAutor>${issuer.document}</CPFAutor>` : `<CNPJAutor>${issuer.document}</CNPJAutor>`;

  const xml =
    `<pedRegEvento xmlns="${NFSE_NAMESPACE}" versao="1.01">` +
    `<infPedReg Id="${id}">` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<verAplic>tributofacil-0.2</verAplic>` +
    `<dhEvento>${brasiliaTime(new Date(Date.now() - 60_000)).dateTime}</dhEvento>` +
    author +
    `<chNFSe>${input.accessKey}</chNFSe>` +
    `<e${CANCEL_EVENT_TYPE}><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>${input.reasonCode}</cMotivo><xMotivo>${escapeXml(input.reason)}</xMotivo></e${CANCEL_EVENT_TYPE}>` +
    `</infPedReg></pedRegEvento>`;

  return signElement(xml, "infPedReg", id, cert);
}
