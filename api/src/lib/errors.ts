// Erro de regra de negócio com código estável e status HTTP sugerido
export class DomainError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 422) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = status;
  }
}
