# Tributo Fácil

Sistema de contabilidade para CPF autônomo, MEI e ME. A primeira funcionalidade é a **emissão de notas fiscais de serviço (NFS-e) pelo WhatsApp**: o cliente envia os dados da nota por mensagem, o sistema emite a nota e devolve o PDF no mesmo chat.

## Sumário

- [Visão geral](#visão-geral)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Requisitos](#requisitos)
- [Como rodar](#como-rodar)
- [Configuração (variáveis de ambiente)](#configuração-variáveis-de-ambiente)
- [Fluxo no WhatsApp](#fluxo-no-whatsapp)
- [Configurar o WhatsApp Cloud API](#configurar-o-whatsapp-cloud-api)
- [Modelo de dados](#modelo-de-dados)
- [API administrativa](#api-administrativa)
- [Emissão de notas](#emissão-de-notas)
- [Modalidades: MEI, ME e CPF](#modalidades-mei-me-e-cpf)
- [Usuários e login](#usuários-e-login)
- [Painel web](#painel-web)
- [Segurança](#segurança)
- [Scripts](#scripts)
- [Problemas comuns](#problemas-comuns)
- [Pendências e próximos passos](#pendências-e-próximos-passos)

## Visão geral

```mermaid
sequenceDiagram
    participant C as Cliente (WhatsApp)
    participant M as Meta Cloud API
    participant A as API (Express)
    participant DB as MySQL
    participant S as Sefin Nacional / ADN

    C->>M: Mensagem com os dados da nota
    M->>A: POST /whatsapp/webhook
    A->>DB: Registra a mensagem e cria o resumo (AWAITING_CONFIRMATION)
    A->>C: Resumo com botões Emitir / Corrigir / Cancelar
    C->>A: Toca em Emitir
    A->>DB: Nota na fila (QUEUED)
    A->>DB: Grava a DPS assinada antes de enviar
    A->>S: DPS assinada (mTLS)
    S-->>A: NFS-e autorizada
    A->>S: Baixa o DANFSe (PDF)
    A->>DB: Nota ISSUED + PDF + venda registrada
    A->>M: Envia o PDF
    M->>C: PDF da nota fiscal
```

O WhatsApp e o painel usam o mesmo comando de emissão ([invoices/commands.ts](api/src/modules/invoices/commands.ts)); muda só a tela. A primeira versão atende **MEI prestador de serviço**; ME/EPP (versão 2) e CPF autônomo já têm lugar na arquitetura, mas ficam bloqueados (veja [Modalidades](#modalidades-mei-me-e-cpf)).

## Estrutura do projeto

```
tributo-facil/
├── api/                      Node.js + Express + TypeScript + MySQL
│   ├── src/
│   │   ├── config/env.ts            validação das variáveis de ambiente
│   │   ├── db/                      pool MySQL, migrations e seed
│   │   ├── lib/                     datas (Brasília), CPF/CNPJ, formatação, DomainError
│   │   ├── middleware/adminAuth.ts  autenticação Bearer da API administrativa
│   │   ├── modules/
│   │   │   ├── taxpayers/           modalidades: um perfil por tipo (mei, me, cpf)
│   │   │   ├── fiscal/              emissão: interface EmissorFiscal, NFS-e Nacional, mock,
│   │   │   │                        certificados, signatário, regras com vigência, rotas de configuração
│   │   │   ├── invoices/            estados da nota, comandos, numeração da DPS e worker da fila
│   │   │   ├── catalog/             catálogo de serviços (cTribNac/NBS) por cliente
│   │   │   ├── authorizations/      procuração eletrônica (Autorização de Acesso da Receita)
│   │   │   ├── sales/               registro de vendas e limite anual do MEI
│   │   │   ├── accounts/            cadastro de clientes e certificados
│   │   │   ├── auth/ client/ admin/ login, sessões e rotas das áreas cliente e admin
│   │   │   └── whatsapp/            webhook, conversa (resumo e botões), parser e cliente da Meta
│   │   ├── scripts/add-cert.ts      certificado A1 do cliente ou da plataforma
│   │   ├── scripts/create-user.ts   cria usuários das áreas /cliente e /admin
│   │   └── server.ts
│   ├── test/                        testes (npm --prefix api test)
│   └── .env.example
├── web/                      React + Vite + TypeScript (landing, /cliente e /admin)
├── docker-compose.yml        MySQL 8.4 local
└── package.json              atalhos (db:up, api, web, migrate, install:all)
```

## Requisitos

- Node.js 22 ou superior
- Docker (para o MySQL local) ou um MySQL 8 próprio
- Conta de desenvolvedor na Meta, com um app do WhatsApp Cloud API (só para uso real)
- Para emitir de verdade: o e-CNPJ A1 (`.pfx`) da plataforma e a procuração de cada MEI na Receita. Como plano B, o certificado A1 do próprio cliente

## Como rodar

```bash
npm run install:all               # instala api/ e web/
cp api/.env.example api/.env      # ajuste os valores (veja a tabela abaixo)
npm run db:up                     # sobe o MySQL (docker compose)
npm run migrate                   # aplica as migrations
npm --prefix api run seed         # cliente de exemplo (opcional)
npm run api                       # API em http://localhost:3333
npm run web                       # painel em http://localhost:5173
```

O painel tem duas áreas com login por e-mail e senha: `/cliente` (área do cliente) e `/admin` (equipe). Crie os usuários depois de migrar (veja [Usuários e login](#usuários-e-login)).

Sem credenciais da Meta, deixe `WHATSAPP_DRY_RUN=true` e `NFE_PROVIDER=mock`. As mensagens que seriam enviadas aparecem no console da API e a nota sai como PDF de teste.

## Configuração (variáveis de ambiente)

Arquivo `api/.env` (modelo em `api/.env.example`).

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `PORT` | não | Porta da API (padrão `3333`) |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | sim | Conexão com o MySQL |
| `ADMIN_API_TOKEN` | sim | Token (mín. 8 caracteres) exigido em `/api/*` no cabeçalho `Authorization: Bearer` |
| `WHATSAPP_VERIFY_TOKEN` | sim | Token que você define e cadastra na Meta para verificar o webhook |
| `WHATSAPP_APP_SECRET` | em produção | Segredo do app Meta; valida a assinatura `X-Hub-Signature-256` dos webhooks |
| `WHATSAPP_ACCESS_TOKEN` | em produção | Token de acesso para enviar mensagens |
| `WHATSAPP_PHONE_NUMBER_ID` | em produção | ID do número de telefone no WhatsApp Business |
| `WHATSAPP_DRY_RUN` | não | `true` (padrão) só registra as mensagens no console, sem enviar |
| `NFE_PROVIDER` | não | `mock` (padrão) ou `nfse_nacional` |
| `NFSE_ENV` | não | `producao_restrita` (padrão, testes sem validade fiscal) ou `producao` |
| `NFSE_SEFIN_URL`, `NFSE_ADN_URL` | não | Sobrescrevem os endereços padrão da Sefin Nacional e do ADN (confirmar na Fase 0) |
| `CERT_ENCRYPTION_KEY` | com `nfse_nacional` | Chave AES-256 em 64 caracteres hexadecimais: `openssl rand -hex 32` |
| `STORAGE_DIR` | não | Pasta onde os PDFs são gravados (padrão `./storage`) |

> Guarde a `CERT_ENCRYPTION_KEY` com cuidado: sem ela, os certificados já cadastrados não podem ser lidos e precisam ser enviados de novo.

## Fluxo no WhatsApp

O cliente precisa estar cadastrado (veja [API administrativa](#api-administrativa)) com o mesmo número que usa no WhatsApp, no formato `55` + DDD + número, por exemplo `5551999999999`.

**1. Pedido de nota.** O cliente manda os dados e o sistema responde com um resumo e três botões:

```
Tomador: Padaria Sol
Documento: 12.345.678/0001-90
Valor: 350,00
Serviço: Manutenção de ar-condicionado
Descrição: Limpeza e recarga de gás
Data: 22/12/2026
```

- `Documento` e `Valor` são obrigatórios. `Documento` aceita CPF ou CNPJ (com dígitos verificadores válidos).
- `Tomador` só é necessário na primeira nota para aquele documento; depois o sistema reaproveita o nome.
- `Serviço` é o nome popular do catálogo do cliente; pode ficar de fora se o cliente tem um único serviço. `Descrição` e `Data` (padrão: hoje) são opcionais.
- `Valor` aceita `150`, `150,50`, `1.500,00` e `R$ 150,00`. Os rótulos não diferenciam maiúsculas nem acentos.

```
Confira a nota:
Serviço: Limpeza e recarga de gás
Cliente: Padaria Sol (12345678000190)
Valor: R$ 350,00
Data: 22/12/2026
[Emitir]  [Corrigir]  [Cancelar]
```

**2. Confirmação.** `Emitir` coloca a nota na fila; `Corrigir` descarta o rascunho e devolve os dados para reenvio; `Cancelar` descarta. A confirmação vale só para a versão exibida do resumo (hash no botão): se algo mudou, o sistema pede para conferir de novo.

**3. Resultado.** O sistema avisa quando a nota for autorizada e envia o PDF. Se demorar mais de 10 minutos, avisa uma vez que segue tentando. Se a Sefin rejeitar, a mensagem explica o motivo (por exemplo, autorização da Receita vencida) e a nota pode ser corrigida.

**Vendas e limite do MEI.**

| Mensagem | Efeito |
| --- | --- |
| `venda unha da Carla 45` | Registra a venda sem nota, mostra o total do mês e do ano e pergunta `[Não]` / `[Sim, emitir]`. Com `Sim`, devolve o modelo já preenchido (com `Referência: V<id>`) para completar o tomador |
| `limite` | Mostra o faturamento do ano e quanto resta do limite |
| `ajuda` | Mostra o modelo |

O sistema avisa ao chegar a 70%, 90% e 100% do limite anual (uma vez por faixa).

Outras respostas:

| Situação | Resposta |
| --- | --- |
| Número não cadastrado ou inativo | Avisa que o número não está cadastrado |
| Mensagem que não é texto | Informa que só entende texto e mostra o modelo |
| Dados faltando ou inválidos | Lista os campos com problema e reenvia o modelo |
| Modalidade ainda não habilitada (ME, CPF) | Informa que a emissão ainda não está disponível |

Mensagens repetidas pela Meta (reentrega do webhook) são ignoradas pelo ID da mensagem, e o ID também é a chave de idempotência da nota: a mesma nota não é criada nem emitida duas vezes.

## Configurar o WhatsApp Cloud API

1. Crie um app do tipo Business em [developers.facebook.com](https://developers.facebook.com) e adicione o produto WhatsApp.
2. Copie o **ID do número de telefone**, gere um **token de acesso permanente** e anote o **segredo do app**. Preencha `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` e `WHATSAPP_APP_SECRET`.
3. Exponha a API com uma URL pública HTTPS (em desenvolvimento, um túnel como o ngrok apontando para a porta 3333).
4. Na configuração do webhook do app, informe:
   - **URL de callback:** `https://SEU-DOMINIO/whatsapp/webhook`
   - **Token de verificação:** o valor de `WHATSAPP_VERIFY_TOKEN`
   - **Campo assinado:** `messages`
5. Coloque `WHATSAPP_DRY_RUN=false` e reinicie a API.

Observações da Meta: o envio do PDF e das respostas só funciona dentro da janela de 24 horas após a última mensagem do cliente; fora dela é preciso usar mensagens de template (ainda não implementado).

## Modelo de dados

Migrations em `api/src/db/migrations`, aplicadas por `npm run migrate` (cada arquivo roda uma vez, registrado em `schema_migrations`).

**`accounts`** — clientes do escritório que emitem notas.

| Coluna | Descrição |
| --- | --- |
| `legal_type` | `CPF`, `MEI` ou `ME` (define o perfil de modalidade) |
| `document` | CPF (11) ou CNPJ (14 dígitos), único |
| `whatsapp_phone` | Número no formato `55DDDNÚMERO`, único |
| `municipal_registration` | Inscrição municipal (opcional) |
| `municipality_code` | Código IBGE do município (7 dígitos) |
| `service_code` | cTribNac do cadastro, usado só por clientes sem catálogo de serviços |
| `cert_pfx_enc`, `cert_password_enc` | Certificado A1 do cliente (plano B), cifrado |
| `dps_counter` | Último número de DPS usado; incrementado de forma atômica |
| `active` | Clientes inativos não conseguem emitir |

**`invoices`** — notas e todo o seu ciclo de vida.

| Coluna | Descrição |
| --- | --- |
| `status` | `DRAFT`, `AWAITING_CONFIRMATION`, `QUEUED`, `SENT`, `VERIFYING`, `ISSUED`, `REJECTED`, `CANCELED`, `REPLACED`, `DISCARDED` |
| `idempotency_key` | Único por cliente; a mesma chave devolve a mesma nota |
| `origin` | `WHATSAPP`, `PANEL` ou `API` |
| `service_id`, `c_trib_nac`, `nbs` | Serviço do catálogo e os códigos usados (cópia no momento da emissão) |
| `amount_cents`, `service_date` | Valor em centavos (inteiro) e data de competência |
| `summary_hash` | Versão do resumo; a confirmação só vale para ela |
| `dps_number`, `dps_id`, `dps_xml` | Número sequencial por cliente, Id de 45 caracteres e a DPS **assinada**, gravada antes do envio |
| `signer`, `environment` | Quem assinou (`PLATFORM` ou `ACCOUNT`) e o ambiente |
| `access_key`, `nfse_xml`, `number`, `pdf_path` | Chave de acesso, XML e número da NFS-e, e o PDF |
| `attempts`, `next_attempt_at`, `locked_until` | Controle da fila e do reenvio |
| `error_code`, `error_message` | Motivo da rejeição, já traduzido |

**`invoice_events`** — histórico completo de cada nota, somente inclusão (`GET /api/invoices/:id/events`).

**`services`** e **`account_services`** — catálogo de serviços (nome popular, `c_trib_nac`, `nbs`, vigência) e os serviços de cada cliente.

**`authorizations`** — procuração eletrônica por cliente: `status` (`NOT_REQUESTED`, `AWAITING_CLIENT`, `AWAITING_CONFIRMATION`, `ACTIVE`, `EXPIRED`, `CANCELED`), validade, último sucesso e último erro.

**`platform_certificate`** — e-CNPJ A1 da plataforma (uma linha), cifrado.

**`customers`** — tomadores de cada cliente. **`sales`** — toda venda, com ou sem nota. **`limit_alerts`** — avisos de 70/90/100% já enviados.

**`fiscal_rules`** — regras com vigência: limite anual do MEI (`mei.annual_limit_cents`) e obrigatoriedade/valores do grupo CBS/IBS (`nfse.ibscbs`). Datas, limites e códigos ficam aqui, nunca como constantes no código.

**`users`** e **`user_sessions`** — logins das áreas `/cliente` e `/admin`.

**`whatsapp_messages`** — log de mensagens de entrada (`IN`) e saída (`OUT`); `wa_message_id` único garante idempotência.

## API administrativa

Todas as rotas `/api/*` exigem o cabeçalho `Authorization: Bearer <ADMIN_API_TOKEN>`. Os corpos e as respostas usam JSON com campos em `snake_case`. Sem o token, a resposta é `401 {"error":"unauthorized"}`.

Erros de validação voltam como `400`:

```json
{ "error": "validation_error", "issues": [{ "field": "document", "message": "CPF (11) ou CNPJ (14 dígitos)" }] }
```

### Clientes

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/accounts` | Lista os clientes |
| `GET` | `/api/accounts/:id` | Detalha um cliente |
| `POST` | `/api/accounts` | Cadastra um cliente |
| `PATCH` | `/api/accounts/:id` | Atualiza dados do cliente |
| `PUT` | `/api/accounts/:id/certificate` | Envia o certificado A1 |
| `DELETE` | `/api/accounts/:id/certificate` | Remove o certificado |

As respostas nunca incluem o certificado; o campo `has_certificate` indica se existe um cadastrado.

**Cadastrar** (`POST /api/accounts`):

```bash
curl -X POST http://localhost:3333/api/accounts \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "João da Silva Serviços de TI",
    "legal_type": "MEI",
    "document": "12.345.678/0001-95",
    "whatsapp_phone": "5551999999999",
    "municipality_code": "4314902",
    "service_code": "010701",
    "email": "joao@exemplo.com"
  }'
```

| Campo | Obrigatório | Regra |
| --- | --- | --- |
| `name` | sim | 2 a 160 caracteres |
| `legal_type` | sim | `CPF`, `MEI` ou `ME`; `CPF` exige documento de 11 dígitos, `MEI` e `ME`, de 14 |
| `document` | sim | CPF ou CNPJ; a pontuação é removida |
| `whatsapp_phone` | sim | 12 ou 13 dígitos: `55` + DDD + número |
| `municipality_code` | para emitir | Código IBGE de 7 dígitos (Porto Alegre: `4314902`) |
| `service_code` | para emitir | Código de tributação nacional, 6 dígitos |
| `municipal_registration` | não | Inscrição municipal, até 30 caracteres |
| `email` | não | E-mail válido |
| `active` | não | `true` por padrão |

Respostas: `201` com o cliente criado; `409` se o documento ou o WhatsApp já existirem.

**Atualizar** (`PATCH /api/accounts/:id`): aceita qualquer subconjunto de `name`, `whatsapp_phone`, `municipal_registration`, `municipality_code`, `service_code`, `email` e `active`. Documento e tipo não mudam depois do cadastro. Respostas: `200`, `400`, `404` ou `409`.

**Enviar o certificado** (`PUT /api/accounts/:id/certificate`):

```bash
curl -X PUT http://localhost:3333/api/accounts/1/certificate \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"pfx_base64\": \"$(base64 < certificado.pfx | tr -d '\n')\", \"password\": \"SENHA\"}"
```

Resposta `200`:

```json
{
  "subject": "CN=EMPRESA TESTE:12345678000195",
  "valid_until": "2027-12-22T00:00:00.000Z",
  "subject_matches_document": true
}
```

O certificado é validado (senha, chave privada e validade) antes de ser salvo. `subject_matches_document: false` indica que o titular do certificado não cita o documento do cliente; confira se é o certificado certo. Erros viram `400 {"error":"invalid_certificate"}`.

Também dá para cadastrar pela linha de comando, sem expor a senha em histórico:

```bash
npm --prefix api run cert:add -- <accountId> caminho/do/certificado.pfx
```

### Notas

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/invoices` | Últimas 200 notas, da mais recente para a mais antiga |
| `GET` | `/api/invoices/:id/events` | Histórico completo da nota |
| `GET` | `/api/invoices/:id/pdf` | PDF da nota (`404` se ainda não foi emitida) |

Campos retornados em `GET /api/invoices`: `id`, `account_id`, `number`, `status`, `origin`, `customer_name`, `customer_document`, `amount_cents`, `error_code`, `error_message`, `issued_at`, `created_at` e `account_name`.

### Configuração fiscal

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` / `POST` | `/api/services` | Lista / cria serviços do catálogo (`popular_name`, `c_trib_nac`, `nbs`, `default_description`, `valid_from`, `valid_to`) |
| `PATCH` | `/api/services/:id` | Ajusta `valid_to`, `notes` e `default_description`. Para mudar o código, encerre a versão e crie outra |
| `GET` / `PUT` | `/api/accounts/:id/services` | Lê / define os serviços do cliente (`{ "service_ids": [1, 2] }`) |
| `GET` / `PUT` | `/api/accounts/:id/authorization` | Lê / registra a procuração do cliente (`status`; `valid_until` obrigatório em `ACTIVE`) |
| `GET` | `/api/fiscal/platform-certificate` | Situação do e-CNPJ da plataforma (validade, alerta com 30 dias ou menos) |
| `PUT` | `/api/fiscal/platform-certificate` | Envia o e-CNPJ A1 da plataforma (`pfx_base64` e `password`) |

Regras que mudam por data (limite do MEI, CBS/IBS) ficam na tabela `fiscal_rules`; veja [Reforma Tributária](#reforma-tributária-cbs-e-ibs).

### Saúde

`GET /health` (sem autenticação) retorna `{"ok":true}`.

## Modalidades: MEI, ME e CPF

Tudo que muda de uma modalidade para outra fica em `modules/taxpayers/`, um perfil por tipo ([types.ts](api/src/modules/taxpayers/types.ts)). O restante do sistema só consulta o perfil de `accounts.legal_type`:

| Ponto de decisão | Onde o perfil é usado |
| --- | --- |
| `enabled` | `assertCanIssue` ([commands.ts](api/src/modules/invoices/commands.ts)) bloqueia a emissão e explica o motivo |
| `regime()` e `issTaxation()` | Montagem da DPS ([dps.ts](api/src/modules/fiscal/nfse-nacional/dps.ts)): `opSimpNac`, `regEspTrib`, `tribISSQN`, `tpRetISSQN` |
| `annualLimitRule` | Limite anual e avisos de 70/90/100% ([sales/service.ts](api/src/modules/sales/service.ts)) |
| `missingData()` | Pendências do cadastro que impedem a emissão |

| Modalidade | Situação | O que falta para habilitar |
| --- | --- | --- |
| **MEI** (`MEI`) | Habilitada (versão 1) | |
| **ME/EPP** (`ME`) | Bloqueada (versão 2) | Definir com o contador a tributação do Simples (alíquota do ISS, retenção, regime de apuração) e implementar `issTaxation()` |
| **Autônomo CPF** (`CPF`) | Bloqueada (fora por enquanto) | Depende de cadastro de prestador na prefeitura (FAQ da NFS-e, 2.2); implementar `issTaxation()` e as regras municipais |

Para habilitar uma modalidade, complete o perfil (`me.ts` ou `cpf.ts`), troque `enabled` para `true` e cubra com testes. Os cadastros de ME e CPF continuam permitidos; só a emissão fica bloqueada.

## Emissão de notas

### Ciclo de vida da nota

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> AWAITING_CONFIRMATION
    AWAITING_CONFIRMATION --> QUEUED: confirma (mesmo hash)
    AWAITING_CONFIRMATION --> DISCARDED
    QUEUED --> SENT: worker reserva a nota
    SENT --> ISSUED: autorizada
    SENT --> REJECTED: Sefin rejeitou
    SENT --> VERIFYING: sem resposta
    VERIFYING --> ISSUED: consulta achou a nota
    VERIFYING --> QUEUED: consulta mostrou que não existe
    VERIFYING --> REJECTED: 24 h sem resposta
    REJECTED --> DRAFT: cliente corrige (nova DPS)
    REJECTED --> DISCARDED
    ISSUED --> CANCELED: evento de cancelamento
```

Todas as trocas passam por `transition()` ([states.ts](api/src/modules/invoices/states.ts)), que valida a transição, faz a troca de forma atômica (`UPDATE ... WHERE status IN (...)`) e grava o evento em `invoice_events`. `REPLACED` existe no modelo, mas a substituição ainda não está implementada.

### Comando de emissão

WhatsApp e painel chamam `createInvoice()`, com a mesma validação: modalidade habilitada, cadastro completo, serviço do catálogo em vigor, CPF/CNPJ do tomador com dígitos verificadores, valor em centavos inteiros, data não futura e regra de CBS/IBS. A **chave de idempotência** (única por cliente) garante que repetir o comando devolve a mesma nota.

### Painel (área do cliente)

Rotas de `CLIENT` (sessão por e-mail e senha), sempre filtradas pela empresa do usuário:

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/client/summary` | Totais, limite anual, autorização e últimas notas |
| `GET` | `/api/client/limit` | Faturamento do ano e limite |
| `GET` | `/api/client/services` | Serviços habilitados |
| `GET` | `/api/client/customers` | Tomadores já usados |
| `GET` / `POST` | `/api/client/invoices` | Lista / cria (`idempotency_key`, `customer_document`, `customer_name`, `amount_cents`, `service_id`, `service_date`, `description`, `sale_id`, `confirm`) |
| `GET` | `/api/client/invoices/:id` | Detalha, com o histórico |
| `PATCH` | `/api/client/invoices/:id` | Corrige uma nota ainda não enviada (gera novo resumo) |
| `POST` | `/api/client/invoices/:id/confirm` | Confirma (`summary_hash` opcional) |
| `POST` | `/api/client/invoices/:id/discard` | Descarta rascunho ou nota rejeitada |
| `POST` | `/api/client/invoices/:id/reopen` | Volta a nota rejeitada para correção |
| `POST` | `/api/client/invoices/:id/cancel` | Cancela uma nota emitida (`reason_code` 1, 2 ou 9; `reason` com 15+ caracteres) |
| `GET` | `/api/client/invoices/:id/pdf` | PDF |
| `GET` / `POST` | `/api/client/sales` | Lista / registra vendas (`description`, `amount_cents`, `sold_at`) |

Com `confirm: true` a criação já confirma (o formulário do painel é a confirmação). Erros de regra voltam como `{ "error": "<código>", "message": "..." }`, por exemplo `invalid_customer_document`, `service_required`, `summary_changed` (`409`), `taxpayer_not_supported`, `ibscbs_not_configured` (`503`) e `cancel_rejected`.

### Quem assina: certificado da plataforma ou do cliente

Segundo o plano ([NFS.pdf](NFS.pdf)), a plataforma usa **um único e-CNPJ A1** e cada MEI a autoriza por procuração eletrônica (Autorização de Acesso no Portal de Serviços da Receita). No XML, `<prest>` leva o CNPJ do cliente e a assinatura é do certificado da plataforma. A escolha é feita por nota em `resolveSigner()` ([signer.ts](api/src/modules/fiscal/signer.ts)):

1. Se a autorização do cliente está `ACTIVE` e dentro da validade **e** há certificado da plataforma, assina com ele (`signer = PLATFORM`).
2. Senão, se o cliente tem certificado A1 próprio, usa o dele (`signer = ACCOUNT`, plano B).
3. Senão, a nota é rejeitada com a orientação do que falta (autorização não solicitada, aguardando o cliente, aguardando confirmação em "Recebidas", vencida...).

Roteiro de uma nova autorização (a equipe registra o andamento em `PUT /api/accounts/:id/authorization`): `AWAITING_CLIENT` (o cliente concede no Portal de Serviços, com validade de até 5 anos e só o serviço da NFS-e) → `AWAITING_CONFIRMATION` (a plataforma confirma em "Recebidas" em até 30 dias) → `ACTIVE` com a data de validade. Nunca peça a senha do gov.br. Se a Sefin devolver `E0718`, a autorização passa sozinha para `EXPIRED` e as notas seguintes ficam bloqueadas até a equipe renovar.

O certificado da plataforma é o item mais crítico: assina por todos os clientes. Ele fica cifrado no banco (mesma `CERT_ENCRYPTION_KEY`); em produção prefira guardar a chave em um cofre. Cadastre com `npm --prefix api run cert:add -- platform caminho/do/certificado.pfx` (ou `PUT /api/fiscal/platform-certificate`) e acompanhe o vencimento em `GET /api/fiscal/platform-certificate` e em `/api/admin/summary`.

### Envio seguro: sem duplicar nota

O worker ([worker.ts](api/src/modules/invoices/worker.ts)) roda a cada 5 s (e logo após a confirmação):

1. **Numeração:** `nDPS` é sequencial por cliente (`accounts.dps_counter`, incremento atômico) e único no banco.
2. **DPS gravada antes de enviar:** monta e assina a DPS e grava `dps_xml` e `dps_id`; qualquer reenvio usa exatamente o mesmo XML.
3. **Envio:** `QUEUED → SENT` reserva a nota (trava por 120 s). Autorizada → `ISSUED`; rejeitada (4xx com erro) → `REJECTED` com a mensagem traduzida.
4. **Sem resposta** (queda de rede, timeout, 5xx, 409, 429) → `VERIFYING`. O worker consulta `HEAD /dps/{id}`: se a nota existe, recupera a chave e conclui; **só se não existir** volta para `QUEUED` e reenvia a mesma DPS. O intervalo aumenta a cada tentativa (15 s até 15 min).
5. **Queda do processo no meio do envio:** uma nota `SENT` com trava vencida vai para `VERIFYING` antes de qualquer reenvio.
6. **PDF:** a nota já está `ISSUED` antes do DANFSe; se o download falhar, o worker repete (até 20 vezes) sem perder a nota. O PDF é enviado ao cliente uma única vez.
7. Passados 10 minutos sem conclusão, o cliente recebe um aviso; depois de 24 horas, a nota vira `REJECTED` (`timeout`) para a equipe verificar.

Ao autorizar, a nota gera (ou liga a uma venda já registrada) o lançamento em `sales`; ao cancelar, o valor deixa de contar no limite.

### Reforma Tributária (CBS e IBS)

O grupo `IBSCBS` da DPS passa a ser obrigatório em 01/01/2027. A regra `nfse.ibscbs` em `fiscal_rules` diz, por data, se ele é exigido e com quais valores (`finNFSe`, `indFinal`, `cIndOp`, `indDest`, `CST`, `cClassTrib`). A migration já traz `required: true` a partir de 2027 com `params: null`: **enquanto o contador não definir os valores, a emissão é bloqueada** (`ibscbs_not_configured`) em vez de enviar a nota errada. Para configurar:

```sql
UPDATE fiscal_rules
SET value = JSON_OBJECT('required', true, 'params', JSON_OBJECT(
  'finNFSe', '0', 'indFinal', '0', 'cIndOp', '<valor>', 'CST', '<valor>', 'cClassTrib', '<valor>'))
WHERE rule_key = 'nfse.ibscbs' AND valid_from = '2027-01-01';
```

O limite anual do MEI (`mei.annual_limit_cents`: R$ 81 mil até 2026, R$ 110 mil em 2027 e R$ 140 mil a partir de 2028, conforme o plano) é lido da mesma tabela. Confirme esses valores e datas com o contador.

### Emissores

A emissão fica atrás da interface `EmissorFiscal` ([types.ts](api/src/modules/fiscal/types.ts)); trocar de caminho (por exemplo, um provedor como a Focus NFe, se aceitar procuração) não afeta o resto do sistema:

```ts
interface EmissorFiscal {
  prepararDps(input, cert): { dpsId; xml }       // monta e assina
  emitir(dps, cert): EmitResult                  // authorized | rejected | unknown
  consultar(dpsId, cert): LookupResult           // found | not_found | error
  cancelar(input, cert): CancelResult            // canceled | rejected | unknown
  substituir(input, cert): EmitResult            // ainda não implementado
  baixarPdf(accessKey, cert): Buffer
}
```

- **`mock`**: autoriza na hora, sem certificado, e gera um PDF de teste sem valor fiscal. Marcadores na descrição simulam falhas: `[mock:lost]` (a nota é gerada, mas a resposta se perde) e `[mock:reject]` (rejeição).
- **`nfse_nacional`**: emissão direta na Sefin Nacional (NFS-e Nacional).

Para criar outro emissor, implemente `EmissorFiscal`, adicione o nome em `NFE_PROVIDER` (`config/env.ts`) e registre em [emissor.ts](api/src/modules/fiscal/emissor.ts).

### NFS-e Nacional

1. Monta a DPS (versão 1.01) com os dados do perfil da modalidade, o serviço do catálogo (`cTribNac`, `cNBS`) e, quando a regra exige, o grupo `IBSCBS`.
2. Assina a `infDPS` (XMLDSig, RSA-SHA256), compacta (gzip + base64) e envia por mTLS em `POST /nfse`.
3. Lê a chave de acesso e o XML da nota; extrai o número (`nNFSe`).
4. Cancelamento: evento `e101101` assinado em `POST /nfse/{chave}/eventos`. A resposta da Sefin é repassada ao cliente (cada prefeitura define o prazo; nada é prometido pelo sistema).
5. PDF: DANFSe no ADN (`/danfse/{chave}`).

Erros da Sefin são traduzidos em [errors.ts](api/src/modules/fiscal/nfse-nacional/errors.ts) (hoje, `E0718`); os demais mostram o código e a descrição do governo.

Ambientes:

| `NFSE_ENV` | Sefin Nacional | `tpAmb` |
| --- | --- | --- |
| `producao_restrita` | `https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional` | 2 |
| `producao` | `https://sefin.nfse.gov.br/SefinNacional` | 1 |

Comece sempre em `producao_restrita`. Notas de produção têm validade fiscal.

#### Itens a validar na Fase 0 (produção restrita)

O código foi exercitado contra uma Sefin simulada (mTLS, rejeição, falha de rede e consulta), não contra o governo. Confirme na primeira emissão real:

- Endereços da Sefin/ADN (o plano cita `.../SefinNacional/nfse` no teste; sobrescreva com `NFSE_SEFIN_URL` e `NFSE_ADN_URL` se necessário) e os nomes dos campos `dpsXmlGZipB64` e `pedidoRegistroEventoXmlGZipB64`.
- Se a autorização do cliente libera `GET /dps/{id}` para o certificado da plataforma (necessário para recuperar a chave depois de uma falha) e o nome exato do serviço da autorização na Receita.
- Layout do evento de cancelamento (Id `PRE` + chave + tipo) e do grupo `IBSCBS`, e o posicionamento dele na DPS.
- Algoritmo da assinatura (RSA-SHA256 em [sign.ts](api/src/modules/fiscal/nfse-nacional/sign.ts)) e formato dos erros devolvidos.
- Tributação do MEI: `tribISSQN=1`, `tpRetISSQN=1`, `totTrib` com `indTotTrib=0`.
- Campos específicos do município (Porto Alegre).

## Usuários e login

Há dois papéis, cada um com a sua área no site:

| Papel | Área | O que vê |
| --- | --- | --- |
| `CLIENT` | `/cliente` | Notas emitidas, faturamento do mês e total, notas em processamento ou com falha, últimas notas e PDF. Só enxerga a empresa (`accounts`) vinculada ao seu usuário |
| `ADMIN` | `/admin` | Quantidade de clientes (por tipo e ativos), totais de notas e valores, lista de clientes com notas emitidas |

As senhas ficam no banco como hash scrypt e **não** vão no código. Crie ou atualize um usuário (se o e-mail já existir, a senha e o vínculo são substituídos e as sessões abertas são encerradas):

```bash
# cliente: vincule a uma empresa já cadastrada (--account-id ou --account-document)
USER_PASSWORD='senha-aqui' npm --prefix api run user:create -- \
  --role client --email cliente@exemplo.com --name "Nome do Cliente" --account-document 12345678000195

# admin
USER_PASSWORD='senha-aqui' npm --prefix api run user:create -- \
  --role admin --email admin@exemplo.com --name "Nome do Admin"
```

Endpoints: `POST /api/auth/login` (`{ email, password }` devolve `{ token, user }`), `GET /api/auth/me`, `POST /api/auth/logout`, `GET /api/client/summary`, `GET /api/client/invoices`, `GET /api/client/invoices/:id/pdf` e, para admin, `GET /api/admin/summary` e `GET /api/admin/clients`. O token de sessão vai em `Authorization: Bearer` e vale 12 horas. Uma sessão `ADMIN` também é aceita nas rotas `/api/accounts` e `/api/invoices`, além do `ADMIN_API_TOKEN`.

## Painel web

`web/` é um app React com a landing page e as áreas `/cliente` e `/admin` (ver [Usuários e login](#usuários-e-login)). A sessão é guardada só na aba do navegador. O servidor de desenvolvimento do Vite encaminha `/api` para `http://localhost:3333`.

A área admin ainda não cadastra clientes; use a [API administrativa](#api-administrativa).

## Segurança

- A API administrativa exige token Bearer (o `ADMIN_API_TOKEN`, comparado em tempo constante, ou uma sessão `ADMIN`).
- Senhas de usuários usam scrypt com salt; os tokens de sessão são aleatórios e só o hash SHA-256 fica no banco. O login limita 5 falhas por e-mail e IP a cada 15 minutos (em memória) e responde igual para e-mail inexistente ou senha errada.
- Webhooks da Meta têm a assinatura `X-Hub-Signature-256` validada com o segredo do app. Sem `WHATSAPP_APP_SECRET`, só são aceitos com `WHATSAPP_DRY_RUN=true`.
- Certificados A1 e senhas ficam cifrados no banco (AES-256-GCM, com `CERT_ENCRYPTION_KEY`) e nunca são devolvidos pela API. O certificado da plataforma assina por todos os clientes: restrinja o acesso e planeje a revogação.
- Toda consulta do painel filtra pela empresa do usuário logado; PDFs e notas de outra empresa respondem `404`.
- A DPS assinada e os XMLs só ficam no banco; a API do cliente nunca os devolve.
- `multipleStatements` do MySQL é usado apenas na conexão de migração, não no pool da aplicação.
- Todas as consultas SQL usam parâmetros; os nomes de coluna do `PATCH` vêm de um schema fixo.
- Não versione `api/.env`, certificados nem a pasta `api/storage` (já estão no `.gitignore`).
- Em produção, publique a API atrás de HTTPS, restrinja o acesso ao banco e faça backup do banco e da `CERT_ENCRYPTION_KEY` separadamente.

## Scripts

Na raiz:

| Comando | O que faz |
| --- | --- |
| `npm run install:all` | Instala as dependências de `api/` e `web/` |
| `npm run db:up` | Sobe o MySQL com Docker |
| `npm run migrate` | Aplica as migrations |
| `npm run api` | API em modo desenvolvimento (recarrega ao salvar) |
| `npm run web` | Painel em modo desenvolvimento |

Em `api/` (`npm --prefix api run <script>`): `dev`, `build`, `start`, `typecheck`, `test`, `migrate`, `seed`, `user:create` e `cert:add`. Em `web/`: `dev`, `build`, `lint` e `preview`.

`npm --prefix api test` roda os testes (parser, CPF/CNPJ, perfis de modalidade, transições de estado, DPS assinada e o emissor da NFS-e Nacional contra uma Sefin simulada com mTLS). Eles não precisam de banco.

## Problemas comuns

- **`EACCES` ao instalar pacotes com npm:** o cache global (`~/.npm`) tem arquivos de root. Corrija com `sudo chown -R $(id -u):$(id -g) ~/.npm` ou use outro cache: `npm_config_cache=$HOME/.npm-tributo npm install`.
- **A API não inicia e reclama de variável:** confira `api/.env` contra a tabela de configuração; `ADMIN_API_TOKEN` precisa de pelo menos 8 caracteres.
- **Webhook não verifica na Meta:** o `WHATSAPP_VERIFY_TOKEN` precisa ser idêntico ao cadastrado lá, e a URL precisa ser pública e HTTPS.
- **Webhook responde 401:** o `WHATSAPP_APP_SECRET` está vazio ou incorreto.
- **Nota `REJECTED`:** veja `invoices.error_code` e `error_message` (ou `GET /api/invoices/:id/events`). Causas comuns: autorização da Receita pendente ou vencida (`E0718`), cadastro sem `municipality_code`, serviço fora do catálogo, CBS/IBS não configurado ou rejeição da Sefin. Depois de corrigir, o cliente usa `POST /api/client/invoices/:id/reopen`.
- **Nota presa em `VERIFYING`:** a Sefin não respondeu; o worker consulta a DPS e só reenvia se ela não existir. Depois de 24 horas vira `REJECTED` (`timeout`) para a equipe conferir no portal.
- **"O cliente ainda não autorizou a plataforma na Receita":** registre a procuração em `PUT /api/accounts/:id/authorization` e cadastre o certificado da plataforma (`cert:add -- platform`), ou envie o certificado do cliente em `PUT /api/accounts/:id/certificate`.
- **`ibscbs_not_configured`:** a partir de 2027 a regra `nfse.ibscbs` exige valores definidos pelo contador (veja [Reforma Tributária](#reforma-tributária-cbs-e-ibs)).
- **`taxpayer_not_supported`:** o cliente é ME ou CPF, modalidades ainda bloqueadas.
- **Porta 3306 em uso ao subir o MySQL:** outro container já a usa; mude a porta no `docker-compose.yml` e `DB_PORT` no `api/.env`.
- **Número não reconhecido no WhatsApp:** o cadastro deve estar no formato `55` + DDD + número, como a Meta envia.

## Pendências e próximos passos

- Validar a emissão em produção restrita e ajustar os itens da [Fase 0](#itens-a-validar-na-fase-0-produção-restrita).
- Tabela de 20 a 30 serviços do MEI e valores de CBS/IBS definidos pelo contador (hoje só há o serviço de exemplo do `seed`).
- Cadastro de clientes, catálogo e autorizações pela área admin (hoje só pela API) e recuperação de senha.
- Telas do painel para emitir, cancelar e registrar vendas (a API já existe).
- Substituição de nota e carta de correção.
- Avisos de vencimento da autorização (30 e 7 dias), lembretes de DAS e DASN-Simei e acesso de leitura para o contador do cliente.
- Cadastro guiado da procuração, consulta de CNPJ e IA para texto livre e áudio no WhatsApp.
- Mensagens de template do WhatsApp para falar com o cliente fora da janela de 24 horas.
- Habilitar ME/EPP (versão 2) e, depois, CPF autônomo.
- Testes de integração com banco (hoje os testes cobrem regras puras e o emissor).
