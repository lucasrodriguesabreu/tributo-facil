import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import forge from "node-forge";
import { env } from "../../config/env.js";
import { pool } from "../../db/pool.js";

export interface Certificate {
  keyPem: string;
  certPem: string;
  notAfter: Date;
  subject: string;
}

const key = () => {
  if (!env.CERT_ENCRYPTION_KEY) throw new Error("CERT_ENCRYPTION_KEY não configurada");
  return Buffer.from(env.CERT_ENCRYPTION_KEY, "hex");
};

// Formato: iv(12) | tag(16) | cifra (AES-256-GCM)
export function encrypt(data: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(blob: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key(), blob.subarray(0, 12));
  decipher.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
}

export function parsePfx(pfx: Buffer, password: string): Certificate {
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), password);

  const keyOid = forge.pki.oids.pkcs8ShroudedKeyBag!;
  const privateKey = p12.getBags({ bagType: keyOid })[keyOid]?.[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!privateKey) throw new Error("PFX sem chave privada");

  const certOid = forge.pki.oids.certBag!;
  const certs = (p12.getBags({ bagType: certOid })[certOid] ?? []).flatMap((b) => (b.cert ? [b.cert] : []));
  // O PFX inclui a cadeia; o certificado do titular é o que casa com a chave privada
  const cert = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.compareTo(privateKey.n) === 0);
  if (!cert) throw new Error("PFX sem certificado correspondente à chave privada");

  return {
    keyPem: forge.pki.privateKeyToPem(privateKey),
    certPem: forge.pki.certificateToPem(cert),
    notAfter: cert.validity.notAfter,
    subject: cert.subject.attributes.map((a) => `${a.shortName}=${a.value}`).join(", "),
  };
}

export async function storeCertificate(accountId: number, pfx: Buffer, password: string) {
  const cert = parsePfx(pfx, password);
  if (cert.notAfter < new Date()) throw new Error(`Certificado expirado em ${cert.notAfter.toISOString()}`);

  const [rows] = await pool.query<RowDataPacket[]>("SELECT document FROM accounts WHERE id = ?", [accountId]);
  const document = rows[0]?.document as string | undefined;
  if (!document) throw new Error("Cliente não encontrado");

  await pool.query("UPDATE accounts SET cert_pfx_enc = ?, cert_password_enc = ? WHERE id = ?", [
    encrypt(pfx),
    encrypt(Buffer.from(password, "utf8")),
    accountId,
  ]);
  return { ...cert, subjectMatchesDocument: cert.subject.includes(document) };
}

export async function loadCertificate(accountId: number): Promise<Certificate> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT cert_pfx_enc, cert_password_enc FROM accounts WHERE id = ?",
    [accountId],
  );
  const row = rows[0];
  if (!row?.cert_pfx_enc || !row.cert_password_enc) {
    throw new Error("Cliente sem certificado digital A1 cadastrado");
  }
  const cert = parsePfx(decrypt(row.cert_pfx_enc as Buffer), decrypt(row.cert_password_enc as Buffer).toString("utf8"));
  if (cert.notAfter < new Date()) throw new Error("Certificado digital do cliente expirado");
  return cert;
}

const DUMMY_CERT_NOTE = "certificado não utilizado pelo emissor de desenvolvimento";

// Usado apenas por emissores que não assinam nada (mock)
export const noCertificate = (): Certificate => ({
  keyPem: "",
  certPem: "",
  notAfter: new Date(8.64e15),
  subject: DUMMY_CERT_NOTE,
});

// e-CNPJ A1 da plataforma: assina as DPS em nome dos clientes que concederam procuração
export async function storePlatformCertificate(pfx: Buffer, password: string) {
  const cert = parsePfx(pfx, password);
  if (cert.notAfter < new Date()) throw new Error(`Certificado expirado em ${cert.notAfter.toISOString()}`);

  await pool.query(
    `INSERT INTO platform_certificate (id, pfx_enc, password_enc, subject, not_after)
     VALUES (1, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE pfx_enc = VALUES(pfx_enc), password_enc = VALUES(password_enc),
       subject = VALUES(subject), not_after = VALUES(not_after)`,
    [encrypt(pfx), encrypt(Buffer.from(password, "utf8")), cert.subject.slice(0, 500), cert.notAfter],
  );
  return cert;
}

export async function loadPlatformCertificate(): Promise<Certificate | null> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT pfx_enc, password_enc FROM platform_certificate WHERE id = 1");
  const row = rows[0];
  if (!row) return null;
  const cert = parsePfx(decrypt(row.pfx_enc as Buffer), decrypt(row.password_enc as Buffer).toString("utf8"));
  if (cert.notAfter < new Date()) throw new Error("Certificado digital da plataforma expirado");
  return cert;
}

export async function platformCertificateStatus() {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT subject, not_after FROM platform_certificate WHERE id = 1");
  const row = rows[0];
  if (!row) return null;
  const notAfter = new Date(row.not_after as string);
  return {
    subject: row.subject as string,
    valid_until: notAfter.toISOString(),
    days_left: Math.floor((notAfter.getTime() - Date.now()) / 86_400_000),
  };
}
