// Variáveis mínimas para importar módulos que leem config/env.ts; deve ser o primeiro import de cada teste
process.env.DB_USER ??= "test";
process.env.DB_PASSWORD ??= "test";
process.env.DB_NAME ??= "test";
process.env.ADMIN_API_TOKEN ??= "test-token-123";
process.env.WHATSAPP_VERIFY_TOKEN ??= "test";
process.env.NFE_PROVIDER ??= "mock";
