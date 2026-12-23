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
    A->>DB: Registra mensagem e nota (PROCESSING)
    A->>S: DPS assinada (mTLS)
    S-->>A: NFS-e autorizada
    A->>S: Baixa o DANFSe (PDF)
    A->>DB: Nota ISSUED + PDF salvo
    A->>M: Envia o PDF
    M->>C: PDF da nota fiscal
```

## Estrutura do projeto

```
tributo-facil/
├── api/                      Node.js + Express + TypeScript + MySQL
│   ├── src/
│   │   ├── config/env.ts            validação das variáveis de ambiente
│   │   ├── db/                      pool MySQL, migrations e seed
│   │   ├── middleware/adminAuth.ts  autenticação Bearer da API administrativa
│   │   ├── modules/
│   │   │   ├── accounts/            cadastro de clientes e certificados
│   │   │   ├── auth/ client/ admin/ login, sessões e rotas das áreas cliente e admin
│   │   │   ├── invoices/            notas: serviço de emissão e rotas
│   │   │   ├── nfe/                 provedores de emissão (mock e NFS-e Nacional)
│   │   │   └── whatsapp/            webhook, parser de mensagens e cliente da Meta
│   │   ├── scripts/add-cert.ts      cadastro de certificado A1 pela linha de comando
│   │   ├── scripts/create-user.ts   cria usuários das áreas /cliente e /admin
│   │   └── server.ts
│   └── .env.example
├── web/                      React + Vite + TypeScript (painel de notas)
├── docker-compose.yml        MySQL 8.4 local
└── package.json              atalhos (db:up, api, web, migrate, install:all)
```

## Requisitos

- Node.js 22 ou superior
- Docker (para o MySQL local) ou um MySQL 8 próprio
- Conta de desenvolvedor na Meta, com um app do WhatsApp Cloud API (só para uso real)
- Certificado digital A1 (`.pfx`) de cada cliente, para emissão na NFS-e Nacional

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
| `CERT_ENCRYPTION_KEY` | com `nfse_nacional` | Chave AES-256 em 64 caracteres hexadecimais: `openssl rand -hex 32` |
| `STORAGE_DIR` | não | Pasta onde os PDFs são gravados (padrão `./storage`) |

> Guarde a `CERT_ENCRYPTION_KEY` com cuidado: sem ela, os certificados já cadastrados não podem ser lidos e precisam ser enviados de novo.

## Fluxo no WhatsApp

O cliente precisa estar cadastrado (veja [API administrativa](#api-administrativa)) com o mesmo número que usa no WhatsApp, no formato `55` + DDD + número, por exemplo `5551999999999`.

Mensagem aceita:

```
Tomador: Maria Silva
Documento: 123.456.789-09
Valor: 1.500,00
Descrição: Manutenção de computador
```

- `Documento` aceita CPF (11 dígitos) ou CNPJ (14), com ou sem pontuação.
- `Valor` aceita `150`, `150,50`, `1.500,00` e `R$ 150,00`.
- Os rótulos aceitam variações (`Cliente` ou `Nome` no lugar de `Tomador`, `Serviço` no lugar de `Descrição`) e não diferenciam maiúsculas nem acentos.

Respostas do sistema:

| Situação | Resposta |
| --- | --- |
| Número não cadastrado ou inativo | Avisa que o número não está cadastrado |
| Mensagem que não é texto | Informa que só entende texto e mostra o modelo |
| Dados faltando ou inválidos | Lista os campos com problema e reenvia o modelo |
| Dados válidos | "Dados recebidos. Estamos emitindo sua nota fiscal..." e, depois, o PDF |
| Falha na emissão | Avisa que não foi possível emitir; o motivo fica em `invoices.error_message` |

Mensagens repetidas pela Meta (reentrega do webhook) são ignoradas pelo ID da mensagem, então a mesma nota não é emitida duas vezes.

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
| `legal_type` | `CPF`, `MEI` ou `ME` |
| `document` | CPF (11) ou CNPJ (14 dígitos), único |
| `whatsapp_phone` | Número no formato `55DDDNÚMERO`, único |
| `municipal_registration` | Inscrição municipal (opcional) |
| `municipality_code` | Código IBGE do município (7 dígitos) |
| `service_code` | Código de tributação nacional do ISS (6 dígitos) |
| `cert_pfx_enc`, `cert_password_enc` | Certificado A1 e senha, cifrados |
| `active` | Clientes inativos não conseguem emitir |

**`invoices`** — notas emitidas.

| Coluna | Descrição |
| --- | --- |
| `status` | `PROCESSING`, `ISSUED` ou `FAILED` |
| `number` | Número da NFS-e |
| `provider_ref` | Referência enviada ao provedor (`tf-<id>`) |
| `pdf_path` | Caminho do PDF dentro de `STORAGE_DIR` |
| `error_message` | Motivo da falha |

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
| `GET` | `/api/invoices/:id/pdf` | PDF da nota (`404` se ainda não foi emitida) |

Campos retornados em `GET /api/invoices`: `id`, `number`, `status`, `customer_name`, `customer_document`, `amount_cents`, `error_message`, `issued_at`, `created_at` e `account_name`.

### Saúde

`GET /health` (sem autenticação) retorna `{"ok":true}`.

## Emissão de notas

A emissão fica atrás da interface `NfeProvider` ([provider.ts](api/src/modules/nfe/provider.ts)):

```ts
interface NfeProvider {
  submit(ref: string, input: IssueInput): Promise<ProviderStatus>;
  status(ref: string, issuer: Issuer): Promise<ProviderStatus>;
}
// ProviderStatus: processing | issued (número + PDF) | failed (mensagem)
```

`submit` pode devolver o resultado final na hora. Se devolver `processing`, o serviço consulta `status` a cada 3 s por cerca de 90 s; depois disso, um reconciliador roda a cada 60 s, termina as notas pendentes e envia o PDF. Notas sem resposta há mais de 30 minutos viram `FAILED`. Um filtro por status no banco impede que o PDF seja entregue duas vezes se a consulta e o reconciliador se cruzarem.

### Provedores

- **`mock`**: gera um PDF de teste sem valor fiscal. Para desenvolvimento.
- **`nfse_nacional`**: emissão direta na Sefin Nacional (NFS-e Nacional), padrão obrigatório para MEI.

Para criar outro provedor, implemente `NfeProvider`, adicione o nome em `NFE_PROVIDER` (`config/env.ts`) e registre em `createNfeProvider()`.

### NFS-e Nacional

O que cada cliente precisa para emitir:

1. Cadastro em `accounts` com `municipality_code` e `service_code` (e `municipal_registration`, se tiver).
2. Certificado digital A1 cadastrado (e-CNPJ para MEI/ME, e-CPF para CPF).
3. Estar apto a emitir no município (para CPF autônomo, cadastro de prestador na prefeitura).

O fluxo de `submit`:

1. Monta a DPS em XML (versão 1.01), com Id de 45 caracteres e `nDPS` igual ao id da nota.
2. Assina a `infDPS` com o certificado do cliente (XMLDSig, RSA-SHA256).
3. Compacta (gzip + base64) e envia por mTLS em `POST /nfse`.
4. Lê a chave de acesso e o XML da nota; extrai o número (`nNFSe`).
5. Baixa o DANFSe (PDF) no ADN.

Se a conexão falhar ou o servidor responder 5xx, a nota fica `PROCESSING` e `status` recupera o resultado com `GET /dps/{id}`. Respostas 4xx viram `FAILED` com a mensagem do governo.

Ambientes:

| `NFSE_ENV` | Sefin Nacional | `tpAmb` |
| --- | --- | --- |
| `producao_restrita` | `https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional` | 2 |
| `producao` | `https://sefin.nfse.gov.br/SefinNacional` | 1 |

Comece sempre em `producao_restrita`. Notas de produção têm validade fiscal.

#### Itens a validar em produção restrita

A documentação técnica do governo não pôde ser consultada automaticamente; confirme na primeira emissão:

- Algoritmo da assinatura: RSA-SHA256 (constantes no topo de [dps.ts](api/src/modules/nfe/dps.ts)); alguns leiautes pedem SHA-1.
- Endpoint `GET /dps/{id}` e URL do DANFSe (`/danfse/{chave}` no ADN).
- Formato dos erros devolvidos pela Sefin.
- Tributação enviada: `tribISSQN=1` (tributável), `tpRetISSQN=1` (não retido) e `totTrib` com `indTotTrib=0`. MEI e ME podem exigir outros valores.
- Campos específicos do município (Porto Alegre) e os grupos da Reforma Tributária (IBS/CBS), que ainda não são enviados.
- Se Porto Alegre aceita a emissão nacional para ME e CPF, ou se mantém o sistema municipal para esses perfis.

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
- Certificados A1 e senhas ficam cifrados no banco (AES-256-GCM, com `CERT_ENCRYPTION_KEY`) e nunca são devolvidos pela API.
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

Em `api/` (`npm --prefix api run <script>`): `dev`, `build`, `start`, `typecheck`, `migrate`, `seed`, `user:create` e `cert:add`. Em `web/`: `dev`, `build`, `lint` e `preview`.

## Problemas comuns

- **`EACCES` ao instalar pacotes com npm:** o cache global (`~/.npm`) tem arquivos de root. Corrija com `sudo chown -R $(id -u):$(id -g) ~/.npm` ou use outro cache: `npm_config_cache=$HOME/.npm-tributo npm install`.
- **A API não inicia e reclama de variável:** confira `api/.env` contra a tabela de configuração; `ADMIN_API_TOKEN` precisa de pelo menos 8 caracteres.
- **Webhook não verifica na Meta:** o `WHATSAPP_VERIFY_TOKEN` precisa ser idêntico ao cadastrado lá, e a URL precisa ser pública e HTTPS.
- **Webhook responde 401:** o `WHATSAPP_APP_SECRET` está vazio ou incorreto.
- **Nota `FAILED`:** veja `invoices.error_message` (ou a coluna `error_message` em `GET /api/invoices`). Causas comuns: cliente sem `municipality_code`/`service_code`, sem certificado, certificado expirado ou rejeição da Sefin.
- **"Cliente sem certificado digital A1 cadastrado":** envie o certificado em `PUT /api/accounts/:id/certificate`.
- **Número não reconhecido no WhatsApp:** o cadastro deve estar no formato `55` + DDD + número, como a Meta envia.

## Pendências e próximos passos

- Validar a emissão em produção restrita e ajustar os itens listados acima.
- Cadastro de clientes pela área admin e recuperação de senha.
- Mensagens de template do WhatsApp para falar com o cliente fora da janela de 24 horas.
- Webhooks de retorno da Sefin no lugar da consulta periódica, se o volume crescer.
- Cancelamento de notas e carta de correção.
- Conversa em etapas e áudio/imagem como entrada.
- Testes automatizados.
