import { commonMissingData, type TaxpayerProfile } from "./types.js";

// Fora por enquanto: o autônomo só com CPF depende de cadastro na prefeitura (FAQ da NFS-e, 2.2).
export const cpfProfile: TaxpayerProfile = {
  legalType: "CPF",
  label: "CPF",
  enabled: false,
  disabledReason: "A emissão para autônomo com CPF ainda não está disponível.",
  documentLength: 11,
  annualLimitRule: null,
  regime: () => ({ opSimpNac: 1, regEspTrib: 5 }),
  issTaxation() {
    throw new Error("Tributação de CPF ainda não implementada");
  },
  missingData(data) {
    return commonMissingData(this, data);
  },
};
