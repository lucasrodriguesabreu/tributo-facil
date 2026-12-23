-- Núcleo fiscal do MEI: estados da nota, idempotência, DPS persistida, catálogo, autorização, vendas e regras com vigência

-- Numeração sequencial da DPS por empresa; o contador é incrementado atomicamente (veja invoices/numbering.ts)
ALTER TABLE accounts
  ADD COLUMN dps_counter BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER cert_password_enc;

-- As notas antigas usaram o id como número da DPS
UPDATE accounts a
SET dps_counter = (SELECT COALESCE(MAX(i.id), 0) FROM invoices i WHERE i.account_id = a.id);

-- Catálogo de serviços definido pelo contador (nome popular -> código nacional), com vigência
CREATE TABLE services (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  popular_name VARCHAR(120) NOT NULL,
  c_trib_nac CHAR(6) NOT NULL COMMENT 'Código de tributação nacional do ISS',
  nbs CHAR(9) NULL COMMENT 'Código NBS do serviço',
  default_description VARCHAR(500) NULL,
  notes VARCHAR(500) NULL,
  valid_from DATE NOT NULL,
  valid_to DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_services_name (popular_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE account_services (
  account_id BIGINT UNSIGNED NOT NULL,
  service_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (account_id, service_id),
  CONSTRAINT fk_account_services_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_account_services_service FOREIGN KEY (service_id) REFERENCES services (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Procuração eletrônica (Autorização de Acesso da Receita) que permite à plataforma emitir pelo cliente
CREATE TABLE authorizations (
  account_id BIGINT UNSIGNED PRIMARY KEY,
  status ENUM('NOT_REQUESTED', 'AWAITING_CLIENT', 'AWAITING_CONFIRMATION', 'ACTIVE', 'EXPIRED', 'CANCELED')
    NOT NULL DEFAULT 'NOT_REQUESTED',
  valid_until DATE NULL,
  confirmed_at TIMESTAMP NULL,
  last_success_at TIMESTAMP NULL,
  last_error VARCHAR(500) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_authorizations_account FOREIGN KEY (account_id) REFERENCES accounts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- e-CNPJ A1 da plataforma (uma única linha), cifrado com AES-256-GCM (CERT_ENCRYPTION_KEY)
CREATE TABLE platform_certificate (
  id TINYINT UNSIGNED PRIMARY KEY,
  pfx_enc MEDIUMBLOB NOT NULL,
  password_enc VARBINARY(512) NOT NULL,
  subject VARCHAR(500) NOT NULL,
  not_after DATETIME NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_platform_certificate_single CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Tomadores (clientes do cliente)
CREATE TABLE customers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  document VARCHAR(14) NOT NULL,
  name VARCHAR(160) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_customers_document (account_id, document),
  CONSTRAINT fk_customers_account FOREIGN KEY (account_id) REFERENCES accounts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Toda venda, com ou sem nota; base do acompanhamento do limite anual do MEI
CREATE TABLE sales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  customer_name VARCHAR(160) NULL,
  description VARCHAR(500) NOT NULL,
  amount_cents BIGINT UNSIGNED NOT NULL,
  sold_at DATE NOT NULL,
  invoice_id BIGINT UNSIGNED NULL,
  voided_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sales_invoice (invoice_id),
  KEY idx_sales_account_date (account_id, sold_at),
  CONSTRAINT fk_sales_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_sales_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Avisos de 70%, 90% e 100% do limite já enviados, para não repetir
CREATE TABLE limit_alerts (
  account_id BIGINT UNSIGNED NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  threshold TINYINT UNSIGNED NOT NULL,
  sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, year, threshold),
  CONSTRAINT fk_limit_alerts_account FOREIGN KEY (account_id) REFERENCES accounts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Regras fiscais com vigência (limites, campos obrigatórios por data)
CREATE TABLE fiscal_rules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_key VARCHAR(80) NOT NULL,
  valid_from DATE NOT NULL,
  valid_to DATE NULL,
  value JSON NOT NULL,
  source VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_fiscal_rules_key (rule_key, valid_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Valores do plano NFS.pdf; confirmar com o contador antes de usar em produção
INSERT INTO fiscal_rules (rule_key, valid_from, valid_to, value, source) VALUES
  ('mei.annual_limit_cents', '2000-01-01', '2026-12-31', '{"cents": 8100000}', 'LC 123/2006'),
  ('mei.annual_limit_cents', '2027-01-01', '2027-12-31', '{"cents": 11000000}', 'LC 238/2026 (confirmar com o contador)'),
  ('mei.annual_limit_cents', '2028-01-01', NULL, '{"cents": 14000000}', 'LC 238/2026, depende de previsão orçamentária (confirmar com o contador)'),
  ('nfse.ibscbs', '2000-01-01', '2026-12-31', '{"required": false, "params": null}', 'FAQ da NFS-e, 15.4 e 20.4'),
  ('nfse.ibscbs', '2027-01-01', NULL, '{"required": true, "params": null}', 'FAQ da NFS-e, 15.4 e 20.4; preencher params com o contador');

-- Estados da nota: DRAFT, AWAITING_CONFIRMATION, QUEUED, SENT, VERIFYING, ISSUED, REJECTED, CANCELED, REPLACED, DISCARDED
ALTER TABLE invoices
  MODIFY status ENUM('PROCESSING', 'FAILED', 'DRAFT', 'AWAITING_CONFIRMATION', 'QUEUED', 'SENT', 'VERIFYING',
    'ISSUED', 'REJECTED', 'CANCELED', 'REPLACED', 'DISCARDED') NOT NULL DEFAULT 'DRAFT';

-- Notas antigas em processamento já podem ter virado nota: o worker consulta a DPS antes de qualquer reenvio
UPDATE invoices SET status = 'VERIFYING' WHERE status = 'PROCESSING';
UPDATE invoices SET status = 'REJECTED' WHERE status = 'FAILED';

ALTER TABLE invoices
  MODIFY status ENUM('DRAFT', 'AWAITING_CONFIRMATION', 'QUEUED', 'SENT', 'VERIFYING',
    'ISSUED', 'REJECTED', 'CANCELED', 'REPLACED', 'DISCARDED') NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN idempotency_key VARCHAR(100) NULL AFTER account_id,
  ADD COLUMN origin ENUM('WHATSAPP', 'PANEL', 'API') NOT NULL DEFAULT 'API' AFTER idempotency_key,
  ADD COLUMN service_id BIGINT UNSIGNED NULL AFTER origin,
  ADD COLUMN customer_id BIGINT UNSIGNED NULL AFTER service_id,
  ADD COLUMN sale_id BIGINT UNSIGNED NULL AFTER customer_id,
  ADD COLUMN c_trib_nac CHAR(6) NULL AFTER service_description,
  ADD COLUMN nbs CHAR(9) NULL AFTER c_trib_nac,
  ADD COLUMN service_date DATE NULL AFTER amount_cents,
  ADD COLUMN summary_hash CHAR(16) NULL AFTER status,
  ADD COLUMN confirmed_by_user_id BIGINT UNSIGNED NULL AFTER summary_hash,
  ADD COLUMN confirmed_at TIMESTAMP NULL AFTER confirmed_by_user_id,
  ADD COLUMN dps_number BIGINT UNSIGNED NULL AFTER confirmed_at,
  ADD COLUMN dps_id VARCHAR(45) NULL AFTER dps_number,
  ADD COLUMN dps_xml MEDIUMTEXT NULL AFTER dps_id,
  ADD COLUMN environment VARCHAR(20) NULL AFTER dps_xml,
  ADD COLUMN signer ENUM('PLATFORM', 'ACCOUNT') NULL AFTER environment,
  ADD COLUMN access_key VARCHAR(50) NULL AFTER signer,
  ADD COLUMN nfse_xml MEDIUMTEXT NULL AFTER access_key,
  ADD COLUMN attempts INT UNSIGNED NOT NULL DEFAULT 0 AFTER nfse_xml,
  ADD COLUMN next_attempt_at DATETIME NULL AFTER attempts,
  ADD COLUMN locked_until DATETIME NULL AFTER next_attempt_at,
  ADD COLUMN delay_notified_at TIMESTAMP NULL AFTER locked_until,
  ADD COLUMN error_code VARCHAR(30) NULL AFTER error_message,
  ADD COLUMN canceled_at TIMESTAMP NULL AFTER issued_at,
  ADD COLUMN cancel_reason VARCHAR(255) NULL AFTER canceled_at,
  ADD UNIQUE KEY uq_invoices_idempotency (account_id, idempotency_key),
  ADD UNIQUE KEY uq_invoices_dps (account_id, dps_number),
  ADD KEY idx_invoices_queue (status, next_attempt_at),
  ADD CONSTRAINT fk_invoices_service FOREIGN KEY (service_id) REFERENCES services (id),
  ADD CONSTRAINT fk_invoices_customer FOREIGN KEY (customer_id) REFERENCES customers (id);

UPDATE invoices SET dps_number = id, service_date = DATE(created_at), signer = 'ACCOUNT';

-- Id da DPS das notas antigas (nDPS = id da nota, série 1), para o worker consultar as que ficaram em processamento
UPDATE invoices i JOIN accounts a ON a.id = i.account_id
SET i.dps_id = CONCAT('DPS', a.municipality_code, IF(CHAR_LENGTH(a.document) = 11, '1', '2'),
  LPAD(a.document, 14, '0'), '00001', LPAD(i.id, 15, '0'))
WHERE a.municipality_code IS NOT NULL;

UPDATE invoices SET next_attempt_at = NOW() WHERE status = 'VERIFYING';

-- Histórico completo da nota, somente inclusão
CREATE TABLE invoice_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_id BIGINT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NULL,
  detail TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_invoice_events_invoice (invoice_id, id),
  CONSTRAINT fk_invoice_events_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
