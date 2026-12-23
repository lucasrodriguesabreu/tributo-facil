import { Login } from './Login'
import { brl, formatDateTime } from './api'
import { useApi } from './useApi'
import { useSession } from './useSession'
import './area.css'

interface Summary {
  accounts: { total: number; active: number; cpf: number; mei: number; me: number }
  invoices: {
    issued_count: number
    processing_count: number
    failed_count: number
    issued_amount_cents: number
    month_issued_count: number
  }
}

interface Client {
  id: number
  name: string
  legal_type: 'CPF' | 'MEI' | 'ME'
  document: string
  email: string | null
  whatsapp_phone: string
  active: number
  invoices_total: number
  invoices_issued: number
  authorization_status: string | null
  issued_amount_cents: number
  last_invoice_at: string | null
}

const AUTHORIZATION_LABEL: Record<string, string> = {
  NOT_REQUESTED: 'Não solicitada',
  AWAITING_CLIENT: 'Aguardando o cliente',
  AWAITING_CONFIRMATION: 'Aguardando confirmação',
  ACTIVE: 'Ativa',
  EXPIRED: 'Vencida',
  CANCELED: 'Cancelada',
}

function Dashboard({ token, name, onLogout }: { token: string; name: string; onLogout: () => void }) {
  const summary = useApi<Summary>('/api/admin/summary', token, onLogout)
  const clients = useApi<Client[]>('/api/admin/clients', token, onLogout)
  const error = summary.error || clients.error

  const reload = () => {
    summary.reload()
    clients.reload()
  }

  return (
    <main className="area">
      <header className="area__header">
        <div>
          <h1>Administração</h1>
          <p className="muted">{name}</p>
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

      {summary.data && (
        <section className="cards" aria-label="Resumo">
          <div className="card">
            <span>Clientes</span>
            <strong>{summary.data.accounts.total}</strong>
            <small>{summary.data.accounts.active} ativos</small>
          </div>
          <div className="card">
            <span>Por tipo</span>
            <strong>
              {summary.data.accounts.mei} MEI · {summary.data.accounts.me} ME · {summary.data.accounts.cpf} CPF
            </strong>
          </div>
          <div className="card">
            <span>Notas emitidas</span>
            <strong>{summary.data.invoices.issued_count}</strong>
            <small>{summary.data.invoices.month_issued_count} neste mês</small>
          </div>
          <div className="card">
            <span>Valor emitido</span>
            <strong>{brl(summary.data.invoices.issued_amount_cents)}</strong>
          </div>
          <div className="card">
            <span>Em processamento</span>
            <strong>{summary.data.invoices.processing_count}</strong>
          </div>
          <div className="card">
            <span>Rejeitadas</span>
            <strong>{summary.data.invoices.failed_count}</strong>
          </div>
        </section>
      )}

      <h2>Clientes</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nome</th>
              <th>Tipo</th>
              <th>Documento</th>
              <th>E-mail</th>
              <th>Notas</th>
              <th>Valor emitido</th>
              <th>Última nota</th>
              <th>Autorização Receita</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {clients.data?.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>{c.legal_type}</td>
                <td>{c.document}</td>
                <td>{c.email ?? '-'}</td>
                <td>
                  {c.invoices_issued}
                  {c.invoices_total !== c.invoices_issued && ` / ${c.invoices_total}`}
                </td>
                <td>{brl(c.issued_amount_cents)}</td>
                <td>{formatDateTime(c.last_invoice_at)}</td>
                <td>{AUTHORIZATION_LABEL[c.authorization_status ?? 'NOT_REQUESTED'] ?? c.authorization_status}</td>
                <td>
                  <span className={`badge badge--${c.active ? 'issued' : 'failed'}`}>
                    {c.active ? 'Ativo' : 'Inativo'}
                  </span>
                </td>
              </tr>
            ))}
            {clients.data?.length === 0 && (
              <tr>
                <td colSpan={9} className="muted">
                  Nenhum cliente cadastrado.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  )
}

export default function AdminArea() {
  const { session, login, logout } = useSession('ADMIN')

  if (!session) {
    return <Login title="Administração" subtitle="Acesso restrito à equipe." onLogin={login} />
  }
  return <Dashboard token={session.token} name={session.user.name} onLogout={logout} />
}
