import { useCallback, useState } from 'react'
import { apiLogin, apiLogout, type Role, type User } from './api'

interface Stored {
  token: string
  user: User
}

const read = (key: string): Stored | null => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') as Stored | null
  } catch {
    return null
  }
}

// Cada área guarda a própria sessão, só enquanto a aba estiver aberta
export function useSession(role: Role) {
  const key = `certus:session:${role}`
  const [session, setSession] = useState<Stored | null>(() => read(key))

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await apiLogin(email, password)
      if (result.user.role !== role) {
        await apiLogout(result.token)
        throw new Error('Este acesso não pertence a esta área')
      }
      sessionStorage.setItem(key, JSON.stringify(result))
      setSession(result)
    },
    [key, role],
  )

  const logout = useCallback(async () => {
    const current = read(key)
    sessionStorage.removeItem(key)
    setSession(null)
    if (current) await apiLogout(current.token)
  }, [key])

  return { session, login, logout }
}
