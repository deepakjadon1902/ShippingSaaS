-- ImageKit stores private sidecar copies and optimized delivery metadata.
-- Encrypted MariaDB legal-document bytes remain the authoritative originals.
ALTER TABLE `tenant_settings`
  ADD COLUMN `brand_logo_file_id` VARCHAR(128) NULL,
  ADD COLUMN `brand_logo_path` VARCHAR(512) NULL,
  ADD COLUMN `brand_logo_updated_at` DATETIME(3) NULL;

