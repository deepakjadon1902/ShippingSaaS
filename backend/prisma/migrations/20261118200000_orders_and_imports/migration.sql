-- AlterTable
ALTER TABLE `billing_jobs` MODIFY `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE', 'ORDER_IMPORT') NOT NULL;

-- CreateTable
CREATE TABLE `merchant_orders` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `merchant_number` VARCHAR(64) NOT NULL,
    `merchant_key` VARCHAR(64) NOT NULL,
    `external_reference` VARCHAR(100) NULL,
    `source` ENUM('MANUAL', 'EXCEL', 'API', 'INTEGRATION') NOT NULL,
    `state` ENUM('DRAFT', 'CONFIRMED', 'READY_TO_SHIP', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `revision` INTEGER NOT NULL DEFAULT 1,
    `customer_name` VARCHAR(100) NOT NULL,
    `customer_email` VARCHAR(254) NULL,
    `customer_phone` VARCHAR(16) NOT NULL,
    `recipient_name` VARCHAR(100) NULL,
    `recipient_phone` VARCHAR(16) NULL,
    `address_1` VARCHAR(200) NOT NULL,
    `address_2` VARCHAR(200) NULL,
    `landmark` VARCHAR(100) NULL,
    `city` VARCHAR(100) NOT NULL,
    `region` VARCHAR(100) NOT NULL,
    `postal_code` VARCHAR(12) NOT NULL,
    `country` CHAR(2) NOT NULL,
    `address_notes` VARCHAR(300) NULL,
    `payment_mode` ENUM('PREPAID', 'COD') NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'INR',
    `subtotal` DECIMAL(14, 2) NOT NULL,
    `shipping` DECIMAL(14, 2) NOT NULL,
    `discount` DECIMAL(14, 2) NOT NULL,
    `tax` DECIMAL(14, 2) NULL,
    `total` DECIMAL(14, 2) NOT NULL,
    `cod_amount` DECIMAL(14, 2) NULL,
    `weight_kg` DECIMAL(8, 3) NULL,
    `length_cm` DECIMAL(8, 2) NULL,
    `width_cm` DECIMAL(8, 2) NULL,
    `height_cm` DECIMAL(8, 2) NULL,
    `package_count` INTEGER NOT NULL DEFAULT 1,
    `handling_notes` VARCHAR(300) NULL,
    `cancellation_reason` VARCHAR(300) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `merchant_orders_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    INDEX `merchant_orders_tenant_id_state_created_at_id_idx`(`tenant_id`, `state`, `created_at`, `id`),
    INDEX `merchant_orders_tenant_id_payment_mode_created_at_id_idx`(`tenant_id`, `payment_mode`, `created_at`, `id`),
    UNIQUE INDEX `merchant_orders_tenant_id_merchant_key_key`(`tenant_id`, `merchant_key`),
    UNIQUE INDEX `merchant_orders_tenant_id_id_key`(`tenant_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `merchant_order_items` (
    `tenant_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `line` INTEGER NOT NULL,
    `product_name` VARCHAR(160) NOT NULL,
    `sku` VARCHAR(80) NULL,
    `quantity` INTEGER NOT NULL,
    `unit_price` DECIMAL(14, 2) NOT NULL,
    `total` DECIMAL(14, 2) NOT NULL,
    `hsn` VARCHAR(8) NULL,
    `metadata` VARCHAR(250) NULL,

    PRIMARY KEY (`tenant_id`, `order_id`, `line`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `merchant_order_events` (
    `tenant_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `from` ENUM('DRAFT', 'CONFIRMED', 'READY_TO_SHIP', 'CANCELLED') NULL,
    `to` ENUM('DRAFT', 'CONFIRMED', 'READY_TO_SHIP', 'CANCELLED') NOT NULL,
    `actor_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`tenant_id`, `order_id`, `revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `merchant_order_commands` (
    `tenant_id` CHAR(36) NOT NULL,
    `request_key` CHAR(36) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `order_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`tenant_id`, `request_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_imports` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `uploaded_by` CHAR(36) NOT NULL,
    `confirmed_by` CHAR(36) NULL,
    `filename` VARCHAR(120) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `file_size` INTEGER NOT NULL,
    `row_count` INTEGER NOT NULL,
    `valid_rows` INTEGER NOT NULL,
    `invalid_rows` INTEGER NOT NULL,
    `duplicate_rows` INTEGER NOT NULL,
    `imported_rows` INTEGER NOT NULL DEFAULT 0,
    `state` ENUM('PREVIEW', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED') NOT NULL DEFAULT 'PREVIEW',
    `error_code` VARCHAR(48) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `completed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `order_imports_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    INDEX `order_imports_state_created_at_id_idx`(`state`, `created_at`, `id`),
    UNIQUE INDEX `order_imports_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `order_imports_tenant_id_digest_key`(`tenant_id`, `digest`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `order_import_rows` (
    `tenant_id` CHAR(36) NOT NULL,
    `import_id` CHAR(36) NOT NULL,
    `row` INTEGER NOT NULL,
    `merchant_number` VARCHAR(64) NULL,
    `state` ENUM('VALID', 'INVALID', 'DUPLICATE', 'IMPORTED') NOT NULL,
    `payload` JSON NULL,
    `errors` JSON NULL,
    `order_id` CHAR(36) NULL,

    INDEX `order_import_rows_tenant_id_import_id_state_row_idx`(`tenant_id`, `import_id`, `state`, `row`),
    UNIQUE INDEX `order_import_rows_tenant_id_order_id_key`(`tenant_id`, `order_id`),
    PRIMARY KEY (`tenant_id`, `import_id`, `row`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `merchant_orders` ADD CONSTRAINT `merchant_orders_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `merchant_order_items` ADD CONSTRAINT `merchant_order_items_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `merchant_order_events` ADD CONSTRAINT `merchant_order_events_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `merchant_order_events` ADD CONSTRAINT `merchant_order_events_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `merchant_order_commands` ADD CONSTRAINT `merchant_order_commands_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `merchant_order_commands` ADD CONSTRAINT `merchant_order_commands_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_imports` ADD CONSTRAINT `order_imports_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_imports` ADD CONSTRAINT `order_imports_uploaded_by_fkey` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_import_rows` ADD CONSTRAINT `order_import_rows_tenant_id_import_id_fkey` FOREIGN KEY (`tenant_id`, `import_id`) REFERENCES `order_imports`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `order_import_rows` ADD CONSTRAINT `order_import_rows_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO schema_baselines (id) VALUES (6);
