import { readFile } from "node:fs/promises";
import { pool } from "../db/pool.js";
import { storeCertificate, storePlatformCertificate } from "../modules/fiscal/certificates.js";

function askHidden(question: string) {
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return new Promise<string>((resolve) => {
    let value = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") process.exit(130);
        value = ch === "\u007f" ? value.slice(0, -1) : value + ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

const [target, pfxPath] = process.argv.slice(2);
const platform = target === "platform";
const accountId = Number(target);
if ((!platform && !Number.isInteger(accountId)) || !pfxPath) {
  console.error("uso: npm run cert:add -- <accountId|platform> <caminho/do/certificado.pfx>");
  process.exit(1);
}

const pfx = await readFile(pfxPath);
const password = await askHidden("Senha do certificado: ");

if (platform) {
  const cert = await storePlatformCertificate(pfx, password);
  console.log(`certificado da plataforma salvo (válido até ${cert.notAfter.toISOString().slice(0, 10)})`);
} else {
  const cert = await storeCertificate(accountId, pfx, password);
  if (!cert.subjectMatchesDocument) {
    console.warn(`atenção: o titular do certificado não menciona o documento do cliente:\n  ${cert.subject}`);
  }
  console.log(`certificado salvo (válido até ${cert.notAfter.toISOString().slice(0, 10)})`);
}
await pool.end();
