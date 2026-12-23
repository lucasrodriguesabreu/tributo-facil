import { cpfProfile } from "./cpf.js";
import { meProfile } from "./me.js";
import { meiProfile } from "./mei.js";
import type { LegalType, TaxpayerProfile } from "./types.js";

export * from "./types.js";

const PROFILES: Record<LegalType, TaxpayerProfile> = {
  MEI: meiProfile,
  ME: meProfile,
  CPF: cpfProfile,
};

export const taxpayerProfile = (legalType: LegalType) => PROFILES[legalType];
