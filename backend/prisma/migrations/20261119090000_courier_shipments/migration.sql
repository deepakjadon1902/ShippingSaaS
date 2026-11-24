-- AlterTable
ALTER TABLE `billing_jobs` MODIFY `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE', 'ORDER_IMPORT', 'COURIER_OPERATION', 'COURIER_QUOTE', 'COURIER_HEALTH') NOT NULL;

-- CreateTable
CREATE TABLE `courier_credentials` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `environment` ENUM('SANDBOX', 'LIVE') NOT NULL,
    `active_slot` VARCHAR(90) NULL,
    `ciphertext` TEXT NOT NULL,
    `key_id` VARCHAR(32) NOT NULL,
    `pickup_pin` CHAR(6) NOT NULL,
    `health_code` VARCHAR(48) NULL,
    `checked_at` DATETIME(3) NULL,
    `retired_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `courier_credentials_active_slot_key`(`active_slot`),
    INDEX `courier_credentials_tenant_id_provider_id_environment_create_idx`(`tenant_id`, `provider_id`, `environment`, `created_at`),
    UNIQUE INDEX `courier_credentials_tenant_id_provider_id_id_key`(`tenant_id`, `provider_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `courier_quotes` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `order_revision` INTEGER NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `credential_id` CHAR(36) NOT NULL,
    `adapter_version` VARCHAR(32) NOT NULL,
    `service_code` VARCHAR(64) NOT NULL,
    `service_name` VARCHAR(96) NOT NULL,
    `provider_quote_ref` VARCHAR(128) NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `estimated` BOOLEAN NOT NULL,
    `assumptions` JSON NOT NULL,
    `source_expiry` BOOLEAN NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expires_at` DATETIME(3) NOT NULL,
    `expired_at` DATETIME(3) NULL,

    INDEX `courier_quotes_tenant_id_order_id_expires_at_idx`(`tenant_id`, `order_id`, `expires_at`),
    UNIQUE INDEX `courier_quotes_tenant_id_provider_id_id_key`(`tenant_id`, `provider_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shipments` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `active_order_id` CHAR(36) NULL,
    `provider_id` CHAR(36) NOT NULL,
    `environment` ENUM('SANDBOX', 'LIVE') NOT NULL,
    `state` ENUM('BOOKED', 'CANCELLED') NOT NULL DEFAULT 'BOOKED',
    `awb` VARCHAR(96) NOT NULL,
    `awb_key` VARCHAR(96) NOT NULL,
    `provider_ref` VARCHAR(128) NOT NULL,
    `service_code` VARCHAR(64) NOT NULL,
    `weight_kg` DECIMAL(8, 3) NOT NULL,
    `length_cm` DECIMAL(8, 2) NOT NULL,
    `width_cm` DECIMAL(8, 2) NOT NULL,
    `height_cm` DECIMAL(8, 2) NOT NULL,
    `declared_value` DECIMAL(14, 2) NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `snapshot` JSON NOT NULL,
    `booked_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `cancelled_at` DATETIME(3) NULL,

    INDEX `shipments_tenant_id_booked_at_id_idx`(`tenant_id`, `booked_at`, `id`),
    INDEX `shipments_tenant_id_order_id_booked_at_idx`(`tenant_id`, `order_id`, `booked_at`),
    UNIQUE INDEX `shipments_tenant_id_active_order_id_key`(`tenant_id`, `active_order_id`),
    UNIQUE INDEX `shipments_provider_id_environment_awb_key_key`(`provider_id`, `environment`, `awb_key`),
    UNIQUE INDEX `shipments_tenant_id_provider_id_id_key`(`tenant_id`, `provider_id`, `id`),
    UNIQUE INDEX `shipments_tenant_id_id_key`(`tenant_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shipment_items` (
    `tenant_id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NOT NULL,
    `line` INTEGER NOT NULL,
    `product_name` VARCHAR(160) NOT NULL,
    `sku` VARCHAR(80) NULL,
    `quantity` INTEGER NOT NULL,
    `unit_price` DECIMAL(14, 2) NOT NULL,

    PRIMARY KEY (`tenant_id`, `shipment_id`, `line`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `courier_operations` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `credential_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NULL,
    `quote_id` CHAR(36) NULL,
    `active_key` VARCHAR(48) NULL,
    `idempotency_key` CHAR(36) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `actor_id` CHAR(36) NOT NULL,
    `request_id` CHAR(36) NOT NULL,
    `kind` ENUM('BOOKING', 'PICKUP', 'CANCELLATION') NOT NULL,
    `state` ENUM('QUEUED', 'DISPATCHING', 'UNCERTAIN', 'PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `adapter_version` VARCHAR(32) NOT NULL,
    `input` JSON NOT NULL,
    `code` VARCHAR(48) NULL,
    `provider_ref` VARCHAR(128) NULL,
    `dispatched_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `courier_operations_tenant_id_kind_created_at_id_idx`(`tenant_id`, `kind`, `created_at`, `id`),
    INDEX `courier_operations_kind_state_created_at_id_idx`(`kind`, `state`, `created_at`, `id`),
    INDEX `courier_operations_tenant_id_shipment_id_kind_state_idx`(`tenant_id`, `shipment_id`, `kind`, `state`),
    UNIQUE INDEX `courier_operations_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `courier_operations_tenant_id_active_key_key`(`tenant_id`, `active_key`),
    UNIQUE INDEX `courier_operations_tenant_id_idempotency_key_key`(`tenant_id`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `courier_operation_events` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `operation_id` CHAR(36) NOT NULL,
    `state` ENUM('QUEUED', 'DISPATCHING', 'UNCERTAIN', 'PENDING', 'CONFIRMED', 'FAILED') NOT NULL,
    `code` VARCHAR(48) NULL,
    `request_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `courier_operation_events_tenant_id_operation_id_created_at_i_idx`(`tenant_id`, `operation_id`, `created_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `courier_credentials` ADD CONSTRAINT `courier_credentials_tenant_id_provider_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`) REFERENCES `tenant_courier_assignments`(`tenant_id`, `provider_id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_quotes` ADD CONSTRAINT `courier_quotes_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_quotes` ADD CONSTRAINT `courier_quotes_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_quotes` ADD CONSTRAINT `courier_quotes_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_quotes` ADD CONSTRAINT `courier_quotes_tenant_id_provider_id_credential_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `credential_id`) REFERENCES `courier_credentials`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipment_items` ADD CONSTRAINT `shipment_items_tenant_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `shipment_id`) REFERENCES `shipments`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_operations` ADD CONSTRAINT `courier_operations_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_operations` ADD CONSTRAINT `courier_operations_tenant_id_order_id_fkey` FOREIGN KEY (`tenant_id`, `order_id`) REFERENCES `merchant_orders`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_operations` ADD CONSTRAINT `courier_operations_tenant_id_provider_id_credential_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `credential_id`) REFERENCES `courier_credentials`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_operations` ADD CONSTRAINT `courier_operations_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `shipments`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_operations` ADD CONSTRAINT `courier_operations_tenant_id_provider_id_quote_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `quote_id`) REFERENCES `courier_quotes`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_operation_events` ADD CONSTRAINT `courier_operation_events_tenant_id_operation_id_fkey` FOREIGN KEY (`tenant_id`, `operation_id`) REFERENCES `courier_operations`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO schema_baselines (id) VALUES (7);
