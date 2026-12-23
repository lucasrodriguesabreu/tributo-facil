import type { ReactNode } from 'react'
import './landing.css'

const WHATSAPP_NUMBER = '5551992556945'
const WHATSAPP_DISPLAY = '+55 51 99255-6945'
const COPYRIGHT_YEAR = new Date().getFullYear()

const whatsappLink = (message: string) =>
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`

const CONTACT_LINK = whatsappLink('Olá! Vim pelo site da Certus e gostaria de saber mais.')

function WhatsAppIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  )
}

function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className={`logo${dark ? ' logo--dark' : ''}`}>
      <svg viewBox="0 0 320 320" aria-hidden="true">
        <rect width="320" height="320" rx="85" className="logo__box" />
        <path
          d="M80 208l54 55 106-133"
          fill="none"
          strokeWidth="30"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="logo__check"
        />
      </svg>
      <span className="logo__word">
        certus<span className="logo__dot">.</span>
      </span>
    </span>
  )
}

const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    width="26"
    height="26"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
)

interface Product {
  title: string
  description: string
  items: string[]
  icon: ReactNode
  message: string
}

const PRODUCTS: Product[] = [
  {
    title: 'Emissão de nota fiscal via WhatsApp',
    description:
      'Mande os dados do serviço na conversa e receba a nota fiscal em PDF no mesmo chat, em segundos.',
    items: ['Sem acessar sistemas da prefeitura', 'Dados do tomador e valor por mensagem', 'PDF da nota na hora'],
    icon: (
      <Icon>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5M9 13h6M9 17h4" />
      </Icon>
    ),
    message: 'Olá! Quero saber mais sobre a emissão de nota fiscal via WhatsApp.',
  },
  {
    title: 'Cobrança automatizada com Pix',
    description:
      'Ao gerar a nota, o Pix para pagamento já é enviado ao seu cliente. Menos cobrança manual, mais recebimento em dia.',
    items: ['Pix enviado junto com a nota', 'Cobrança sem esforço', 'Acompanhe o que foi pago'],
    icon: (
      <Icon>
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <circle cx="12" cy="12" r="2.5" />
        <path d="M6.5 9.5v.01M17.5 14.5v.01" />
      </Icon>
    ),
    message: 'Olá! Quero saber mais sobre a cobrança automatizada com Pix.',
  },
  {
    title: 'Contabilidade digital simplificada',
    description:
      'Livro-caixa, obrigações acessórias e DEFIS/DASN-SIMEI em dia. Um passo além da declaração de IR, para quem precisa de contador mas não quer contratar um profissional em tempo integral.',
    items: ['Livro-caixa', 'Obrigações acessórias', 'DEFIS e DASN-SIMEI'],
    icon: (
      <Icon>
        <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
        <path d="M5 17a3 3 0 0 1 3-3h11M9 8h6" />
      </Icon>
    ),
    message: 'Olá! Quero saber mais sobre a contabilidade digital simplificada.',
  },
  {
    title: 'Dashboard financeiro e fluxo de caixa',
    description:
      'Um painel mensal simples que cruza as notas emitidas com as despesas que você informa no WhatsApp e mostra quanto sobrou.',
    items: ['Notas emitidas x despesas', 'Visão mensal do que sobrou', 'Para quem hoje não controla nada'],
    icon: (
      <Icon>
        <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />
      </Icon>
    ),
    message: 'Olá! Quero saber mais sobre o dashboard financeiro e fluxo de caixa.',
  },
  {
    title: 'Consultoria de enquadramento tributário',
    description:
      'Avisamos automaticamente quando o faturamento chega perto do teto do MEI ou do Simples e sugerimos a migração de regime antes que vire problema.',
    items: ['Alerta de proximidade do teto', 'Sugestão de mudança de regime', 'Evite desenquadramento surpresa'],
    icon: (
      <Icon>
        <path d="M12 3l9 16H3z" />
        <path d="M12 10v4M12 17v.01" />
      </Icon>
    ),
    message: 'Olá! Quero saber mais sobre a consultoria de enquadramento tributário.',
  },
]

const STEPS = [
  { title: 'Chame no WhatsApp', text: 'Fale com a gente e conte sobre o seu negócio. Sem formulários longos.' },
  { title: 'Envie os dados', text: 'Informe serviço, valor e cliente. A nota sai e o Pix vai junto.' },
  { title: 'Acompanhe tudo', text: 'Receba alertas, veja seu fluxo de caixa e deixe as obrigações com a gente.' },
]

const FAQ = [
  {
    q: 'Para quem é a Certus?',
    a: 'Para MEI, ME e profissionais autônomos que querem resolver notas, impostos e obrigações sem planilha e sem burocracia.',
  },
  {
    q: 'Preciso instalar algum aplicativo?',
    a: 'Não. Você usa o WhatsApp que já tem no celular. O dashboard é acessado pelo navegador.',
  },
  {
    q: 'Posso contratar apenas um dos serviços?',
    a: 'Pode. Fale com a gente pelo WhatsApp e montamos o que faz sentido para o seu momento.',
  },
  {
    q: 'Como funciona o alerta de teto do MEI e do Simples?',
    a: 'Acompanhamos o seu faturamento a partir das notas emitidas e avisamos quando você estiver perto do limite, sugerindo a melhor mudança de regime.',
  },
]

export default function Landing() {
  return (
    <div className="landing">
      <header className="nav">
        <div className="container nav__inner">
          <a href="#topo" aria-label="Certus">
            <Logo dark />
          </a>
          <nav className="nav__links" aria-label="Principal">
            <a href="#produtos">Produtos</a>
            <a href="#como-funciona">Como funciona</a>
            <a href="#faq">Dúvidas</a>
          </nav>
          <a className="btn btn--outline btn--sm" href="/cliente">
            Área do cliente
          </a>
          <a className="btn btn--light btn--sm" href={CONTACT_LINK} target="_blank" rel="noopener noreferrer">
            Fale conosco
          </a>
        </div>
      </header>

      <main id="topo">
        <section className="hero">
          <div className="container hero__inner">
            <div className="hero__text">
              <p className="eyebrow">Certus</p>
              <h1>Contabilidade sem complicação, direto no WhatsApp.</h1>
              <p className="hero__lead">
                Notas fiscais, cobrança com Pix, obrigações em dia e controle financeiro para MEI, ME e
                profissionais técnicos. Tudo numa única conversa.
              </p>
              <div className="hero__actions">
                <a className="btn btn--light" href={CONTACT_LINK} target="_blank" rel="noopener noreferrer">
                  <WhatsAppIcon /> Falar no WhatsApp
                </a>
                <a className="btn btn--outline" href="#produtos">
                  Ver produtos
                </a>
              </div>
            </div>

            <div className="chat" aria-hidden="true">
              <div className="chat__bar">
                <span className="chat__avatar" />
                Certus
              </div>
              <div className="chat__body">
                <p className="bubble bubble--out">Nota de R$ 1.500 para Studio Aurora, design de logo</p>
                <p className="bubble bubble--in">
                  Nota emitida
                  <small>NFS-e nº 128 em PDF</small>
                </p>
                <p className="bubble bubble--in">
                  Pix para pagamento enviado ao cliente
                  <small>Cobrança acompanhada automaticamente</small>
                </p>
                <p className="bubble bubble--alert">
                  Atenção: você já usou 85% do teto anual do MEI. Vamos conversar sobre o seu enquadramento?
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="produtos">
          <div className="container">
            <p className="eyebrow eyebrow--green">Produtos</p>
            <h2>Tudo o que o seu negócio precisa para ficar em dia</h2>
            <p className="section__lead">
              Cinco soluções que funcionam juntas, sem sistemas complicados e sem contratar um contador em tempo
              integral.
            </p>

            <div className="grid">
              {PRODUCTS.map((p, i) => (
                <article className={`card${i === 2 ? ' card--wide' : ''}`} key={p.title}>
                  <span className="card__icon">{p.icon}</span>
                  <h3>{p.title}</h3>
                  <p>{p.description}</p>
                  <ul>
                    {p.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                  <a className="card__link" href={whatsappLink(p.message)} target="_blank" rel="noopener noreferrer">
                    Quero saber mais
                  </a>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="section section--tint" id="como-funciona">
          <div className="container">
            <p className="eyebrow eyebrow--green">Como funciona</p>
            <h2>Três passos, uma conversa</h2>
            <ol className="steps">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <span className="steps__n">{i + 1}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="section" id="faq">
          <div className="container container--narrow">
            <p className="eyebrow eyebrow--green">Dúvidas</p>
            <h2>Perguntas frequentes</h2>
            <div className="faq">
              {FAQ.map((f) => (
                <details key={f.q}>
                  <summary>{f.q}</summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="cta">
          <div className="container cta__inner">
            <h2>Pronto para resolver tudo pelo WhatsApp?</h2>
            <p>Chame a gente e conte como podemos ajudar o seu negócio.</p>
            <a className="btn btn--light" href={CONTACT_LINK} target="_blank" rel="noopener noreferrer">
              <WhatsAppIcon /> Fale com a gente
            </a>
            <span className="cta__number">{WHATSAPP_DISPLAY}</span>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer__inner">
          <Logo dark />
          <p>
            Contabilidade descomplicada para MEI, ME e profissionais técnicos.
            <br />
            WhatsApp:{' '}
            <a href={CONTACT_LINK} target="_blank" rel="noopener noreferrer">
              {WHATSAPP_DISPLAY}
            </a>
          </p>
          <small>© {COPYRIGHT_YEAR} Certus. Todos os direitos reservados.</small>
        </div>
      </footer>

      <a
        className="fab"
        href={CONTACT_LINK}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Falar com a Certus no WhatsApp"
      >
        <WhatsAppIcon size={28} />
      </a>
    </div>
  )
}
