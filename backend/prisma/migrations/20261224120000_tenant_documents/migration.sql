-- Private legal/business documents. Bytes remain encrypted in MariaDB; no public URL is stored.
CREATE TABLE `tenant_documents` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `uploaded_by` CHAR(36) NOT NULL,
    `category` ENUM('AADHAAR', 'BUSINESS_PAN', 'CIN', 'GST_CERTIFICATE', 'BUSINESS_REGISTRATION', 'OTHER') NOT NULL,
    `original_filename` VARCHAR(255) NOT NULL,
    `extension` VARCHAR(8) NOT NULL,
    `mime_type` VARCHAR(120) NOT NULL,
    `byte_size` INT NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `key_id` VARCHAR(32) NOT NULL,
    `ciphertext` MEDIUMBLOB NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `tenant_documents_tenant_id_sha256_key`(`tenant_id`, `sha256`),
    INDEX `tenant_documents_tenant_id_category_created_at_idx`(`tenant_id`, `category`, `created_at`),
    INDEX `tenant_documents_uploaded_by_idx`(`uploaded_by`),
    PRIMARY KEY (`id`),
    CONSTRAINT `tenant_documents_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `tenant_documents_uploaded_by_fkey` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

ALTER TABLE `onboarding_plans`
  ADD COLUMN `three_month_amount` INT NULL,
  ADD COLUMN `six_month_amount` INT NULL;

ALTER TABLE `billing_checkouts`
  MODIFY `interval` ENUM('MONTHLY', 'ANNUAL', 'THREE_MONTH', 'SIX_MONTH') NOT NULL;
