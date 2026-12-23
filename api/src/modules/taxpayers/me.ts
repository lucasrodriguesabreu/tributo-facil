import { commonMissingData, type TaxpayerProfile } from "./types.js";

// Versão 2. Já usa o sistema nacional desde 01/11/2026, mas falta definir a tributação
// (alíquota do ISS no Simples, retenções, regime de apuração) com o contador.
export const meProfile: TaxpayerProfile = {
  legalType: "ME",
  label: "ME/EPP",
  enabled: false,
  disabledReason: "A emissão para ME e EPP ainda não está disponível.",
  documentLength: 14,
  annualLimitRule: null,
  regime: () => ({ opSimpNac: 3, regApTribSN: 1, regEspTrib: 0 }),
  issTaxation() {
    throw new Error("Tributação de ME/EPP ainda não implementada");
  },
  missingData(data) {
    return commonMissingData(this, data);
  },
};
