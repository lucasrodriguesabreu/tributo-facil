import { useCallback, useEffect, useState } from 'react'
import './App.css'

interface Invoice {
  id: number
  number: string | null
  status: 'PROCESSING' | 'ISSUED' | 'FAILED'
  customer_name: string
  customer_document: string
  amount_cents: number
  account_name: string
  created_at: string
}

const STATUS_LABEL: Record<Invoice['status'], string> = {
  PROCESSING: 'Processando',
  ISSUED: 'Emitida',
  FAILED: 'Falhou',
}

const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export default function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem('adminToken') ?? '')
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [error, setError] = useState('')

  const headers = { Authorization: `Bearer ${token}` }

  const load = useCallback(async () => {
    if (!token) return
    const res = await fetch('/api/invoices', { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) {
      setError(res.status === 401 ? 'Token inválido' : 'Erro ao carregar notas')
      return
    }
    setError('')
    setInvoices(await res.json())
  }, [token])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  const openPdf = async (id: number) => {
    const res = await fetch(`/api/invoices/${id}/pdf`, { headers })
    if (res.ok) window.open(URL.createObjectURL(await res.blob()))
  }

  if (!token) {
    return (
      <main className="admin">
        <h1>Tributo Fácil</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const value = new FormData(e.currentTarget).get('token') as string
            sessionStorage.setItem('adminToken', value)
            setToken(value)
          }}
        >
          <input name="token" type="password" placeholder="Token de acesso" required />
          <button type="submit">Entrar</button>
        </form>
      </main>
    )
  }

  return (
    <main className="admin">
      <h1>Notas fiscais</h1>
      <button onClick={() => void load()}>Atualizar</button>
      <button
        onClick={() => {
          sessionStorage.removeItem('adminToken')
          setToken('')
          setInvoices([])
        }}
      >
        Sair
      </button>
      {error && <p role="alert">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Nº</th>
            <th>Emitente</th>
            <th>Tomador</th>
            <th>Valor</th>
            <th>Status</th>
            <th>Data</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {invoices.map((i) => (
            <tr key={i.id}>
              <td>{i.number ?? '-'}</td>
              <td>{i.account_name}</td>
              <td>{i.customer_name}</td>
              <td>{brl(i.amount_cents)}</td>
              <td>{STATUS_LABEL[i.status]}</td>
              <td>{new Date(i.created_at).toLocaleString('pt-BR')}</td>
              <td>{i.status === 'ISSUED' && <button onClick={() => void openPdf(i.id)}>PDF</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  )
}
