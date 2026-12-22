-- Clientes do escritório (CPF técnico, MEI, ME) que emitem notas via WhatsApp
CREATE TABLE accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  legal_type ENUM('CPF', 'MEI', 'ME') NOT NULL,
  document VARCHAR(14) NOT NULL,
  municipal_registration VARCHAR(30) NULL,
  email VARCHAR(160) NULL,
  whatsapp_phone VARCHAR(20) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_accounts_document (document),
  UNIQUE KEY uq_accounts_whatsapp (whatsapp_phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE invoices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  customer_name VARCHAR(160) NOT NULL,
  customer_document VARCHAR(14) NOT NULL,
  service_description TEXT NOT NULL,
  amount_cents BIGINT UNSIGNED NOT NULL,
  status ENUM('PROCESSING', 'ISSUED', 'FAILED') NOT NULL DEFAULT 'PROCESSING',
  number VARCHAR(30) NULL,
  provider_ref VARCHAR(100) NULL,
  pdf_path VARCHAR(255) NULL,
  error_message VARCHAR(500) NULL,
  issued_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_invoices_account (account_id, created_at),
  CONSTRAINT fk_invoices_account FOREIGN KEY (account_id) REFERENCES accounts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Log de mensagens; wa_message_id único garante idempotência contra reentrega do webhook
CREATE TABLE whatsapp_messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  wa_message_id VARCHAR(128) NULL,
  direction ENUM('IN', 'OUT') NOT NULL,
  phone VARCHAR(20) NOT NULL,
  body TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_wa_message (wa_message_id),
  KEY idx_wa_phone (phone, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
