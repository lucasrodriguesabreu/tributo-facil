// Ponto de entrada em CommonJS para hospedagens (como a Hostinger/LiteSpeed)
// cujo loader de Node.js carrega o arquivo de entrada via require().
// O require() não suporta um grafo ESM com top-level await (ERR_REQUIRE_ASYNC_MODULE),
// então este arquivo é puro CommonJS e apenas importa dinamicamente o servidor real
// (ESM, compilado em dist/server.js), o que é permitido a partir de um módulo CJS.
import("./dist/server.js").catch((err) => {
  console.error("Falha ao iniciar a API:", err);
  process.exit(1);
});
