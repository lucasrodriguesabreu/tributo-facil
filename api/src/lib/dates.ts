// Horário de Brasília (UTC-3, sem horário de verão desde 2019)
export function brasiliaTime(date: Date = new Date()) {
  const local = new Date(date.getTime() - 3 * 3_600_000).toISOString();
  return {
    // AAAA-MM-DDTHH:mm:ss-03:00
    dateTime: `${local.slice(0, 19)}-03:00`,
    // AAAA-MM-DD
    date: local.slice(0, 10),
    year: Number(local.slice(0, 4)),
  };
}

export const isIsoDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
