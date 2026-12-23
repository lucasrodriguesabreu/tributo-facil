import { commonMissingData, type TaxpayerProfile } from "./types.js";

// Versão 1: MEI prestador de serviço, emissão pela NFS-e Nacional.
// O ISS do MEI já está no DAS, então a nota não destaca alíquota nem retenção.
export const meiProfile: TaxpayerProfile = {
  legalType: "MEI",
  label: "MEI",
  enabled: true,
  documentLength: 14,
  annualLimitRule: "mei.annual_limit_cents",
  regime: () => ({ opSimpNac: 2, regEspTrib: 0 }),
  issTaxation: () => ({ tribISSQN: 1, tpRetISSQN: 1 }),
  missingData(data) {
    return commonMissingData(this, data);
  },
};
