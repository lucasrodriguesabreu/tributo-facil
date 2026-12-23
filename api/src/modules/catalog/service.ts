import type { RowDataPacket } from "mysql2";
import { pool } from "../../db/pool.js";
import { DomainError } from "../../lib/errors.js";
import type { Account } from "../accounts/repository.js";

export interface CatalogService extends RowDataPacket {
  id: number;
  popular_name: string;
  c_trib_nac: string;
  nbs: string | null;
  default_description: string | null;
}

export interface ResolvedService {
  id: number | null;
  name: string | null;
  cTribNac: string;
  nbs: string | null;
  defaultDescription: string | null;
}

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

// Serviços do cliente que estão em vigor na data informada
export async function listAccountServices(accountId: number, date: string) {
  const [rows] = await pool.query<CatalogService[]>(
    `SELECT s.id, s.popular_name, s.c_trib_nac, s.nbs, s.default_description
     FROM account_services a JOIN services s ON s.id = a.service_id
     WHERE a.account_id = ? AND s.valid_from <= ? AND (s.valid_to IS NULL OR s.valid_to >= ?)
     ORDER BY s.popular_name`,
    [accountId, date, date],
  );
  return rows;
}

const toResolved = (s: CatalogService): ResolvedService => ({
  id: s.id,
  name: s.popular_name,
  cTribNac: s.c_trib_nac,
  nbs: s.nbs,
  defaultDescription: s.default_description,
});

export async function findAccountServiceByName(accountId: number, name: string, date: string) {
  const wanted = normalize(name);
  const match = (await listAccountServices(accountId, date)).find((s) => normalize(s.popular_name) === wanted);
  return match ? toResolved(match) : null;
}

// Só aceita serviços do catálogo ligados ao cliente. Sem escolha explícita, usa o único serviço do cliente;
// clientes antigos sem catálogo seguem usando o cTribNac do cadastro.
export async function resolveService(account: Account, serviceId: number | undefined, date: string): Promise<ResolvedService> {
  const services = await listAccountServices(account.id, date);

  if (serviceId !== undefined) {
    const chosen = services.find((s) => s.id === serviceId);
    if (!chosen) throw new DomainError("service_not_allowed", "Serviço não habilitado para este cliente ou fora de vigência");
    return toResolved(chosen);
  }
  if (services.length === 1) return toResolved(services[0]!);
  if (services.length > 1) {
    throw new DomainError("service_required", `Informe o serviço: ${services.map((s) => s.popular_name).join(", ")}`);
  }
  if (account.service_code) {
    return { id: null, name: null, cTribNac: account.service_code, nbs: null, defaultDescription: null };
  }
  throw new DomainError("service_missing", "Nenhum serviço habilitado para este cliente. Fale com o seu contador.");
}
