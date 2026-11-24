-- AlterTable
ALTER TABLE `billing_jobs` MODIFY `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE', 'ORDER_IMPORT', 'COURIER_OPERATION', 'COURIER_QUOTE', 'COURIER_HEALTH', 'TRACKING_POLL', 'TRACKING_WEBHOOK', 'LABEL_GENERATE') NOT NULL;

-- CreateTable
CREATE TABLE `shipping_labels` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `created_by_id` CHAR(36) NOT NULL,
    `active_key` CHAR(64) NULL,
    `type` ENUM('OFFICIAL_COURIER', 'MERCHANT_BRANDED') NOT NULL,
    `format` ENUM('PROVIDER_PDF', 'A4', 'THERMAL_4X6', 'THERMAL_100X150') NOT NULL,
    `state` ENUM('PENDING', 'PROCESSING', 'READY', 'FAILED', 'UNAVAILABLE', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
    `options` JSON NOT NULL,
    `error_code` VARCHAR(48) NULL,
    `filename` VARCHAR(96) NOT NULL,
    `mime_type` VARCHAR(32) NULL,
    `byte_size` INTEGER NULL,
    `page_count` INTEGER NULL,
    `width_pt` DOUBLE NULL,
    `height_pt` DOUBLE NULL,
    `provider_label_ref` VARCHAR(128) NULL,
    `provider_metadata` JSON NULL,
    `provider_expires_at` DATETIME(3) NULL,
    `expires_at` DATETIME(3) NULL,
    `dispatched_at` DATETIME(3) NULL,
    `dispatch_mode` VARCHAR(16) NULL,
    `dispatch_version` VARCHAR(32) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `shipping_labels_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    INDEX `shipping_labels_state_expires_at_idx`(`state`, `expires_at`),
    INDEX `shipping_labels_state_error_code_created_at_idx`(`state`, `error_code`, `created_at`),
    UNIQUE INDEX `shipping_labels_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `shipping_labels_tenant_id_active_key_key`(`tenant_id`, `active_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shipping_label_assets` (
    `label_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `key_id` VARCHAR(32) NOT NULL,
    `ciphertext` MEDIUMBLOB NOT NULL,

    UNIQUE INDEX `shipping_label_assets_tenant_id_label_id_key`(`tenant_id`, `label_id`),
    PRIMARY KEY (`label_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `label_batches` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `actor_id` CHAR(36) NOT NULL,
    `request_key` CHAR(36) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `type` ENUM('OFFICIAL_COURIER', 'MERCHANT_BRANDED') NOT NULL,
    `format` ENUM('PROVIDER_PDF', 'A4', 'THERMAL_4X6', 'THERMAL_100X150') NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `label_batches_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    UNIQUE INDEX `label_batches_tenant_id_id_key`(`tenant_id`, `id`),
    UNIQUE INDEX `label_batches_tenant_id_request_key_key`(`tenant_id`, `request_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `label_batch_items` (
    `tenant_id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,
    `label_id` CHAR(36) NULL,
    `rejection` VARCHAR(48) NULL,

    INDEX `label_batch_items_tenant_id_label_id_idx`(`tenant_id`, `label_id`),
    PRIMARY KEY (`tenant_id`, `batch_id`, `position`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `shipping_labels` ADD CONSTRAINT `shipping_labels_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipping_labels` ADD CONSTRAINT `shipping_labels_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `shipments`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipping_labels` ADD CONSTRAINT `shipping_labels_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shipping_label_assets` ADD CONSTRAINT `shipping_label_assets_tenant_id_label_id_fkey` FOREIGN KEY (`tenant_id`, `label_id`) REFERENCES `shipping_labels`(`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `label_batches` ADD CONSTRAINT `label_batches_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `label_batches` ADD CONSTRAINT `label_batches_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `label_batch_items` ADD CONSTRAINT `label_batch_items_tenant_id_batch_id_fkey` FOREIGN KEY (`tenant_id`, `batch_id`) REFERENCES `label_batches`(`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `label_batch_items` ADD CONSTRAINT `label_batch_items_tenant_id_label_id_fkey` FOREIGN KEY (`tenant_id`, `label_id`) REFERENCES `shipping_labels`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO schema_baselines (id) VALUES (9);
