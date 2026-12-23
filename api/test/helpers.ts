import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";
import type { Certificate } from "../src/modules/fiscal/certificates.js";

// Certificado autoassinado só para testes
export function testCertificate(): Certificate & { pfx: Buffer; password: string } {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const forgeKey = forge.pki.privateKeyFromPem(keyPem);
  const publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);

  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const attrs = [{ name: "commonName", value: "PLATAFORMA TESTE:12345678000195" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(forgeKey, forge.md.sha256.create());

  const password = "senha-de-teste";
  const p12 = forge.pkcs12.toPkcs12Asn1(forgeKey, [cert], password, { algorithm: "3des" });
  return {
    keyPem,
    certPem: forge.pki.certificateToPem(cert),
    notAfter: cert.validity.notAfter,
    subject: "CN=PLATAFORMA TESTE:12345678000195",
    pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary"),
    password,
  };
}
