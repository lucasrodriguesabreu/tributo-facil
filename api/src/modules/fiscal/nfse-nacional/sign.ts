import { SignedXml } from "xml-crypto";
import type { Certificate } from "../certificates.js";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const SIGNATURE_ALGORITHM = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const DIGEST_ALGORITHM = "http://www.w3.org/2001/04/xmlenc#sha256";

// Assina o elemento `element` (identificado por Id) e coloca a Signature logo depois dele
export function signElement(xml: string, element: string, id: string, cert: Certificate) {
  const sig = new SignedXml({
    privateKey: cert.keyPem,
    publicCert: cert.certPem,
    signatureAlgorithm: SIGNATURE_ALGORITHM,
    canonicalizationAlgorithm: C14N,
  });
  sig.addReference({
    xpath: `//*[local-name(.)='${element}']`,
    uri: `#${id}`,
    transforms: [ENVELOPED, C14N],
    digestAlgorithm: DIGEST_ALGORITHM,
  });
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='${element}']`, action: "after" } });
  return sig.getSignedXml();
}

export const escapeXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
