import { Login } from './Login'
import { brl, formatDateTime, openPdf } from './api'
import { useApi } from './useApi'
import { useSession } from './useSession'
import './area.css'

interface Invoice {
  id: number
  number: string | null
  status: 'PROCESSING' | 'ISSUED' | 'FAILED'
  customer_name: string
  customer_document: string
  service_description: string
  amount_cents: number
  error_message: string | null
  created_at: string
}

interface Summary {
  account: { name: string; legal_type: 'CPF' | 'MEI' | 'ME'; document: string; active: number }
  totals: {
    issued_count: number
    processing_count: number
    failed_count: number
    issued_amount_cents: number
    month_issued_count: number
    month_issued_amount_cents: number
  }
  recent_invoices: Invoice[]
}

const STATUS_LABEL: Record<Invoice['status'], string> = {
  PROCESSING: 'Processando',
  ISSUED: 'Emitida',
  FAILED: 'Falhou',
}

function Dashboard({ token, name, onLogout }: { token: string; name: string; onLogout: () => void }) {
  const { data, error, reload } = useApi<Summary>('/api/client/summary', token, onLogout)

  return (
    <main className="area">
      <header className="area__header">
        <div>
          <h1>Olá, {name}</h1>
          {data && (
            <p className="muted">
              {data.account.name} · {data.account.legal_type}
            </p>
          )}
        </div>
        <div className="area__actions">
          <button onClick={reload}>Atualizar</button>
          <button onClick={onLogout}>Sair</button>
        </div>
      </header>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      {data && (
        <>
          <section className="cards" aria-label="Resumo">
            <div className="card">
              <span>Notas emitidas</span>
              <strong>{data.totals.issued_count}</strong>
            </div>
            <div className="card">
              <span>Emitidas neste mês</span>
              <strong>{data.totals.month_issued_count}</strong>
            </div>
            <div className="card">
              <span>Faturado neste mês</span>
              <strong>{brl(data.totals.month_issued_amount_cents)}</strong>
            </div>
            <div className="card">
              <span>Faturado no total</span>
              <strong>{brl(data.totals.issued_amount_cents)}</strong>
            </div>
            <div className="card">
              <span>Em processamento</span>
              <strong>{data.totals.processing_count}</strong>
            </div>
            <div className="card">
              <span>Com falha</span>
              <strong>{data.totals.failed_count}</strong>
            </div>
          </section>

          <h2>Últimas notas</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nº</th>
                  <th>Tomador</th>
                  <th>Serviço</th>
                  <th>Valor</th>
                  <th>Status</th>
                  <th>Data</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.recent_invoices.map((i) => (
                  <tr key={i.id}>
                    <td>{i.number ?? '-'}</td>
                    <td>{i.customer_name}</td>
                    <td className="truncate">{i.service_description}</td>
                    <td>{brl(i.amount_cents)}</td>
                    <td>
                      <span className={`badge badge--${i.status.toLowerCase()}`}>{STATUS_LABEL[i.status]}</span>
                    </td>
                    <td>{formatDateTime(i.created_at)}</td>
                    <td>
                      {i.status === 'ISSUED' && (
                        <button onClick={() => void openPdf(`/api/client/invoices/${i.id}/pdf`, token)}>PDF</button>
                      )}
                    </td>
                  </tr>
                ))}
                {data.recent_invoices.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      Nenhuma nota emitida ainda. Envie os dados pelo WhatsApp para emitir a primeira.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  )
}

export default function ClientArea() {
  const { session, login, logout } = useSession('CLIENT')

  if (!session) {
    return (
      <Login
        title="Área do cliente"
        subtitle="Acompanhe suas notas fiscais e o seu faturamento."
        onLogin={login}
      />
    )
  }
  return <Dashboard token={session.token} name={session.user.name} onLogout={logout} />
}
