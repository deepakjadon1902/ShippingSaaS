-- AlterTable
ALTER TABLE `billing_jobs` MODIFY `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE', 'ORDER_IMPORT', 'COURIER_OPERATION', 'COURIER_QUOTE', 'COURIER_HEALTH', 'TRACKING_POLL', 'TRACKING_WEBHOOK', 'LABEL_GENERATE', 'FINANCIAL_RECONCILIATION', 'FINANCIAL_IMPORT', 'FINANCIAL_STALE') NOT NULL;

-- CreateTable
CREATE TABLE `cod_settlements` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `expected_amount` DECIMAL(14, 2) NOT NULL,
    `collected_amount` DECIMAL(14, 2) NULL,
    `reported_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `received_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `deduction_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `discrepancy_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `status` ENUM('NOT_APPLICABLE', 'PENDING', 'PARTIAL', 'SETTLED', 'DISPUTED', 'REVERSED') NOT NULL DEFAULT 'PENDING',
    `last_reconciled_at` DATETIME(3) NULL,
    `settled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `cod_settlements_tenant_id_status_updated_at_id_idx`(`tenant_id`, `status`, `updated_at`, `id`),
    INDEX `cod_settlements_tenant_id_provider_id_updated_at_id_idx`(`tenant_id`, `provider_id`, `updated_at`, `id`),
    UNIQUE INDEX `cod_settlements_tenant_id_shipment_id_key`(`tenant_id`, `shipment_id`),
    UNIQUE INDEX `cod_settlements_tenant_id_provider_id_shipment_id_key`(`tenant_id`, `provider_id`, `shipment_id`),
    UNIQUE INDEX `cod_settlements_tenant_id_id_key`(`tenant_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `courier_remittances` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NULL,
    `settlement_id` CHAR(36) NULL,
    `import_id` CHAR(36) NULL,
    `source` ENUM('PROVIDER_API', 'PROVIDER_WEBHOOK', 'STATEMENT_UPLOAD', 'MANUAL') NOT NULL,
    `state` ENUM('PENDING', 'MATCHED', 'UNMATCHED', 'DISPUTED', 'REVERSED') NOT NULL DEFAULT 'PENDING',
    `verification` ENUM('UNVERIFIED', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'UNVERIFIED',
    `awb` VARCHAR(96) NOT NULL,
    `external_reference` VARCHAR(128) NULL,
    `idempotency_key` VARCHAR(180) NOT NULL,
    `gross_amount` DECIMAL(14, 2) NOT NULL,
    `deduction_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `currency` CHAR(3) NOT NULL,
    `reported_at` DATETIME(3) NOT NULL,
    `evidence_ref` VARCHAR(180) NOT NULL,
    `note` VARCHAR(300) NULL,
    `verified_at` DATETIME(3) NULL,
    `verified_by_id` CHAR(36) NULL,
    `created_by_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `courier_remittances_tenant_id_awb_reported_at_id_idx`(`tenant_id`, `awb`, `reported_at`, `id`),
    INDEX `courier_remittances_tenant_id_state_reported_at_id_idx`(`tenant_id`, `state`, `reported_at`, `id`),
    UNIQUE INDEX `courier_remittances_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `courier_remittances_tenant_id_provider_id_idempotency_key_key`(`tenant_id`, `provider_id`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `settlement_imports` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `uploaded_by` CHAR(36) NOT NULL,
    `confirmed_by` CHAR(36) NULL,
    `filename` VARCHAR(120) NOT NULL,
    `content_type` VARCHAR(120) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `file_size` INTEGER NOT NULL,
    `row_count` INTEGER NOT NULL,
    `valid_rows` INTEGER NOT NULL,
    `invalid_rows` INTEGER NOT NULL,
    `duplicate_rows` INTEGER NOT NULL,
    `imported_rows` INTEGER NOT NULL DEFAULT 0,
    `state` ENUM('PREVIEW', 'CONFIRMED', 'FAILED', 'EXPIRED') NOT NULL DEFAULT 'PREVIEW',
    `error_code` VARCHAR(48) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `confirmed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `settlement_imports_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    INDEX `settlement_imports_state_expires_at_id_idx`(`state`, `expires_at`, `id`),
    UNIQUE INDEX `settlement_imports_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `settlement_imports_tenant_id_provider_id_digest_key`(`tenant_id`, `provider_id`, `digest`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `settlement_import_rows` (
    `tenant_id` CHAR(36) NOT NULL,
    `import_id` CHAR(36) NOT NULL,
    `row` INTEGER NOT NULL,
    `state` ENUM('VALID', 'INVALID', 'DUPLICATE', 'IMPORTED', 'UNMATCHED') NOT NULL,
    `awb` VARCHAR(96) NULL,
    `external_reference` VARCHAR(128) NULL,
    `gross_amount` DECIMAL(14, 2) NULL,
    `deduction_amount` DECIMAL(14, 2) NULL,
    `currency` CHAR(3) NULL,
    `reported_at` DATETIME(3) NULL,
    `evidence_ref` VARCHAR(180) NULL,
    `payload` JSON NULL,
    `errors` JSON NULL,
    `remittance_id` CHAR(36) NULL,

    INDEX `settlement_import_rows_tenant_id_import_id_state_row_idx`(`tenant_id`, `import_id`, `state`, `row`),
    PRIMARY KEY (`tenant_id`, `import_id`, `row`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `financial_ledger_entries` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `settlement_id` CHAR(36) NULL,
    `remittance_id` CHAR(36) NULL,
    `kind` ENUM('COD_EXPECTED', 'COD_RECEIVED', 'COURIER_DEDUCTION', 'ADJUSTMENT', 'REVERSAL') NOT NULL,
    `direction` ENUM('DEBIT', 'CREDIT') NOT NULL,
    `state` ENUM('POSTED', 'REVERSED') NOT NULL DEFAULT 'POSTED',
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `idempotency_key` VARCHAR(180) NOT NULL,
    `reversal_of_id` CHAR(36) NULL,
    `reason` VARCHAR(300) NOT NULL,
    `metadata` JSON NULL,
    `actor_id` CHAR(36) NULL,
    `posted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `financial_ledger_entries_tenant_id_posted_at_id_idx`(`tenant_id`, `posted_at`, `id`),
    INDEX `financial_ledger_entries_tenant_id_settlement_id_posted_at_i_idx`(`tenant_id`, `settlement_id`, `posted_at`, `id`),
    UNIQUE INDEX `financial_ledger_entries_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `financial_ledger_entries_tenant_id_idempotency_key_key`(`tenant_id`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `financial_exceptions` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NULL,
    `shipment_id` CHAR(36) NULL,
    `remittance_id` CHAR(36) NULL,
    `settlement_id` CHAR(36) NULL,
    `import_id` CHAR(36) NULL,
    `kind` ENUM('UNKNOWN_AWB', 'AMOUNT_MISMATCH', 'DUPLICATE_ENTRY', 'MISSING_SHIPMENT', 'INVALID_REFERENCE', 'DISPUTED_AMOUNT') NOT NULL,
    `state` ENUM('OPEN', 'RESOLVED', 'REJECTED') NOT NULL DEFAULT 'OPEN',
    `awb` VARCHAR(96) NULL,
    `expected_amount` DECIMAL(14, 2) NULL,
    `reported_amount` DECIMAL(14, 2) NULL,
    `currency` CHAR(3) NULL,
    `reason` VARCHAR(300) NOT NULL,
    `resolution` VARCHAR(300) NULL,
    `created_by_id` CHAR(36) NULL,
    `resolved_by_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolved_at` DATETIME(3) NULL,

    INDEX `financial_exceptions_tenant_id_state_created_at_id_idx`(`tenant_id`, `state`, `created_at`, `id`),
    INDEX `financial_exceptions_tenant_id_provider_id_awb_idx`(`tenant_id`, `provider_id`, `awb`),
    UNIQUE INDEX `financial_exceptions_tenant_id_id_key`(`tenant_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `cod_settlements` ADD CONSTRAINT `cod_settlements_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cod_settlements` ADD CONSTRAINT `cod_settlements_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cod_settlements` ADD CONSTRAINT `cod_settlements_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `shipments`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cod_settlements` ADD CONSTRAINT `cod_settlements_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `shipments`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_tenant_id_settlement_id_fkey` FOREIGN KEY (`tenant_id`, `settlement_id`) REFERENCES `cod_settlements`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_tenant_id_import_id_fkey` FOREIGN KEY (`tenant_id`, `import_id`) REFERENCES `settlement_imports`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_remittances` ADD CONSTRAINT `courier_remittances_verified_by_id_fkey` FOREIGN KEY (`verified_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_imports` ADD CONSTRAINT `settlement_imports_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_imports` ADD CONSTRAINT `settlement_imports_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_imports` ADD CONSTRAINT `settlement_imports_uploaded_by_fkey` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_imports` ADD CONSTRAINT `settlement_imports_confirmed_by_fkey` FOREIGN KEY (`confirmed_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_import_rows` ADD CONSTRAINT `settlement_import_rows_tenant_id_import_id_fkey` FOREIGN KEY (`tenant_id`, `import_id`) REFERENCES `settlement_imports`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `settlement_import_rows` ADD CONSTRAINT `settlement_import_rows_tenant_id_remittance_id_fkey` FOREIGN KEY (`tenant_id`, `remittance_id`) REFERENCES `courier_remittances`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_ledger_entries` ADD CONSTRAINT `financial_ledger_entries_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_ledger_entries` ADD CONSTRAINT `financial_ledger_entries_tenant_id_settlement_id_fkey` FOREIGN KEY (`tenant_id`, `settlement_id`) REFERENCES `cod_settlements`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_ledger_entries` ADD CONSTRAINT `financial_ledger_entries_tenant_id_remittance_id_fkey` FOREIGN KEY (`tenant_id`, `remittance_id`) REFERENCES `courier_remittances`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_ledger_entries` ADD CONSTRAINT `financial_ledger_entries_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_ledger_entries` ADD CONSTRAINT `financial_ledger_entries_reversal_of_id_fkey` FOREIGN KEY (`reversal_of_id`) REFERENCES `financial_ledger_entries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_exceptions` ADD CONSTRAINT `financial_exceptions_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_exceptions` ADD CONSTRAINT `financial_exceptions_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_exceptions` ADD CONSTRAINT `financial_exceptions_tenant_id_settlement_id_fkey` FOREIGN KEY (`tenant_id`, `settlement_id`) REFERENCES `cod_settlements`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_exceptions` ADD CONSTRAINT `financial_exceptions_tenant_id_remittance_id_fkey` FOREIGN KEY (`tenant_id`, `remittance_id`) REFERENCES `courier_remittances`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_exceptions` ADD CONSTRAINT `financial_exceptions_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `financial_exceptions` ADD CONSTRAINT `financial_exceptions_resolved_by_id_fkey` FOREIGN KEY (`resolved_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

