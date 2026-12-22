-- Certificado A1 (.pfx) e senha do cliente, cifrados com AES-256-GCM (CERT_ENCRYPTION_KEY)
ALTER TABLE accounts
  ADD COLUMN cert_pfx_enc MEDIUMBLOB NULL AFTER service_code,
  ADD COLUMN cert_password_enc VARBINARY(512) NULL AFTER cert_pfx_enc;
