export const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// AAAA-MM-DD -> DD/MM/AAAA
export const brDate = (iso: string) => iso.split("-").reverse().join("/");
