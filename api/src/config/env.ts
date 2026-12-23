import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().default(3333),
  DB_HOST: z.string().default("127.0.0.1"),
  DB_PORT: z.coerce.number().default(3306),
  DB_USER: z.string(),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string(),
  ADMIN_API_TOKEN: z.string().min(8),
  WHATSAPP_VERIFY_TOKEN: z.string().min(1),
  WHATSAPP_APP_SECRET: z.string().default(""),
  WHATSAPP_ACCESS_TOKEN: z.string().default(""),
  WHATSAPP_PHONE_NUMBER_ID: z.string().default(""),
  WHATSAPP_DRY_RUN: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  NFE_PROVIDER: z.enum(["mock", "nfse_nacional"]).default("mock"),
  NFSE_ENV: z.enum(["producao_restrita", "producao"]).default("producao_restrita"),
  // Sobrescrevem os endereços padrão da Sefin Nacional e do ADN
  NFSE_SEFIN_URL: z.url().optional(),
  NFSE_ADN_URL: z.url().optional(),
  CERT_ENCRYPTION_KEY: z
    .union([z.string().regex(/^[0-9a-fA-F]{64}$/, "deve ter 64 caracteres hexadecimais"), z.literal("")])
    .optional()
    .transform((v) => v || undefined),
  STORAGE_DIR: z.string().default("./storage"),
});

export const env = schema.parse(process.env);
