export type LegalType = "CPF" | "MEI" | "ME";

// Dados do emitente que as regras de cada modalidade inspecionam
export interface TaxpayerData {
  name: string;
  document: string;
  municipalityCode: string | null;
}

export interface TaxRegime {
  // opSimpNac da DPS: 1 não optante, 2 MEI, 3 ME/EPP
  opSimpNac: 1 | 2 | 3;
  regApTribSN?: 1 | 2 | 3;
  // regEspTrib da DPS: 0 nenhum, 5 microempreendedor individual etc.
  regEspTrib: number;
}

// ISSQN informado no grupo trib/tribMun da DPS
export interface IssTaxation {
  tribISSQN: 1 | 2 | 3 | 4;
  tpRetISSQN: 1 | 2 | 3;
}

// Tudo que muda de uma modalidade para outra fica aqui; o restante do sistema consulta o perfil
export interface TaxpayerProfile {
  legalType: LegalType;
  label: string;
  // Só modalidades habilitadas podem emitir notas; as demais ficam cadastráveis, mas bloqueadas
  enabled: boolean;
  disabledReason?: string;
  documentLength: 11 | 14;
  // Chave em fiscal_rules do limite anual de faturamento; null quando não há limite a acompanhar
  annualLimitRule: string | null;
  regime(): TaxRegime;
  issTaxation(): IssTaxation;
  // Pendências do cadastro que impedem a emissão
  missingData(data: TaxpayerData): string[];
}

export class TaxpayerNotSupportedError extends Error {
  constructor(profile: TaxpayerProfile) {
    super(profile.disabledReason ?? `Emissão para ${profile.label} ainda não está disponível`);
    this.name = "TaxpayerNotSupportedError";
  }
}

export function commonMissingData(profile: TaxpayerProfile, data: TaxpayerData): string[] {
  const missing: string[] = [];
  if (data.document.length !== profile.documentLength) {
    missing.push(`documento do ${profile.label} deve ter ${profile.documentLength} dígitos`);
  }
  if (!data.municipalityCode) missing.push("código IBGE do município");
  return missing;
}
