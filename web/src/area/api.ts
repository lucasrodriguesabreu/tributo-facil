export type Role = 'CLIENT' | 'ADMIN'

export interface User {
  id: number
  email: string
  name: string
  role: Role
}

export const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export const formatDateTime = (value: string | null) =>
  value ? new Date(value).toLocaleString('pt-BR') : '-'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function parseError(res: Response) {
  const body = (await res.json().catch(() => null)) as { message?: string } | null
  return new ApiError(res.status, body?.message ?? 'Não foi possível concluir a operação')
}

export async function apiGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw await parseError(res)
  return res.json() as Promise<T>
}

export async function apiLogin(email: string, password: string) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) throw await parseError(res)
  return res.json() as Promise<{ token: string; user: User }>
}

export async function apiLogout(token: string) {
  await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(
    () => undefined,
  )
}

export async function openPdf(path: string, token: string) {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } })
  if (res.ok) window.open(URL.createObjectURL(await res.blob()))
}
