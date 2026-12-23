interface RawError {
  codigo?: string;
  Codigo?: string;
  descricao?: string;
  Descricao?: string;
  complemento?: string;
}

export interface SefinErrorBody {
  erro?: RawError[];
  erros?: RawError[];
}

// Traduz códigos da Sefin Nacional para mensagens que o cliente entende
const FRIENDLY: Record<string, string> = {
  E0718: "Sua autorização na Receita venceu ou não foi encontrada. Renove a autorização no Portal de Serviços da Receita.",
};

// Códigos que indicam problema na autorização (procuração) do cliente, e não na nota
const AUTHORIZATION_CODES = new Set(["E0718"]);

export function translateErrors(body: SefinErrorBody) {
  const list = [...(body.erros ?? []), ...(body.erro ?? [])].map((e) => ({
    code: e.codigo ?? e.Codigo ?? "",
    description: [e.descricao ?? e.Descricao ?? "", e.complemento ?? ""].filter(Boolean).join(" - "),
  }));
  if (list.length === 0) return null;

  const code = list[0]!.code;
  const message = list
    .map((e) => FRIENDLY[e.code] ?? `${e.code} ${e.description}`.trim())
    .filter((m, i, all) => all.indexOf(m) === i)
    .join("; ");
  return { code: code || "sefin", message, authorizationProblem: list.some((e) => AUTHORIZATION_CODES.has(e.code)) };
}
