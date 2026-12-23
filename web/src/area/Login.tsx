import { useState, type FormEvent } from 'react'
import './area.css'

interface Props {
  title: string
  subtitle: string
  onLogin: (email: string, password: string) => Promise<void>
}

export function Login({ title, subtitle, onLogin }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      await onLogin(String(form.get('email')), String(form.get('password')))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao entrar')
      setBusy(false)
    }
  }

  return (
    <main className="area area--login">
      <form className="login" onSubmit={(e) => void submit(e)}>
        <a className="login__brand" href="/">
          certus<span>.</span>
        </a>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
        <label>
          E-mail
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label>
          Senha
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  )
}
