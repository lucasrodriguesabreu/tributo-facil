import { env } from "../../config/env.js";
import { MockEmissor } from "./mock/emissor.js";
import { NfseNacionalEmissor } from "./nfse-nacional/emissor.js";
import type { EmissorFiscal } from "./types.js";

// Trocar de emissor (NFS-e Nacional direta, provedor como a Focus NFe) não afeta o resto do sistema
function createEmissor(): EmissorFiscal {
  switch (env.NFE_PROVIDER) {
    case "mock":
      return new MockEmissor();
    case "nfse_nacional":
      return new NfseNacionalEmissor();
  }
}

export const emissor = createEmissor();
