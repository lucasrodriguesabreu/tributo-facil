import { useCallback, useEffect, useState } from 'react'
import { ApiError, apiGet } from './api'

export function useApi<T>(path: string, token: string, onExpired: () => void) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    apiGet<T>(path, token)
      .then((result) => {
        if (cancelled) return
        setData(result)
        setError('')
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 401) onExpired()
        else setError(err instanceof Error ? err.message : 'Erro ao carregar')
      })
    return () => {
      cancelled = true
    }
  }, [path, token, version, onExpired])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { data, error, reload }
}
