-- Dados do emitente exigidos pela NFS-e Nacional
ALTER TABLE accounts
  ADD COLUMN municipality_code CHAR(7) NULL COMMENT 'Código IBGE do município do emitente' AFTER municipal_registration,
  ADD COLUMN service_code CHAR(6) NULL COMMENT 'Código de tributação nacional do ISS (cTribNac)' AFTER municipality_code;
