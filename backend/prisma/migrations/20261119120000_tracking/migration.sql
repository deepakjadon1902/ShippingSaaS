-- AlterTable
ALTER TABLE `billing_jobs` MODIFY `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE', 'ORDER_IMPORT', 'COURIER_OPERATION', 'COURIER_QUOTE', 'COURIER_HEALTH', 'TRACKING_POLL', 'TRACKING_WEBHOOK') NOT NULL;

-- CreateTable
CREATE TABLE `tracking_syncs` (
    `shipment_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `state` ENUM('PENDING', 'SUCCESS', 'FAILED', 'UNAVAILABLE') NOT NULL DEFAULT 'PENDING',
    `status` ENUM('BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERY_ATTEMPTED', 'DELIVERED', 'EXCEPTION', 'RTO_INITIATED', 'RTO_IN_TRANSIT', 'RTO_DELIVERED', 'UNKNOWN') NOT NULL DEFAULT 'BOOKED',
    `status_at` DATETIME(3) NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `last_attempt_at` DATETIME(3) NULL,
    `last_success_at` DATETIME(3) NULL,
    `last_manual_at` DATETIME(3) NULL,
    `poll_activated_at` DATETIME(3) NULL,
    `last_error` VARCHAR(48) NULL,
    `new_events` INTEGER NOT NULL DEFAULT 0,

    INDEX `tracking_syncs_provider_id_last_success_at_idx`(`provider_id`, `last_success_at`),
    UNIQUE INDEX `tracking_syncs_tenant_id_provider_id_shipment_id_key`(`tenant_id`, `provider_id`, `shipment_id`),
    PRIMARY KEY (`shipment_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tracking_events` (
    `id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `source` ENUM('POLL', 'WEBHOOK') NOT NULL,
    `status` ENUM('BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERY_ATTEMPTED', 'DELIVERED', 'EXCEPTION', 'RTO_INITIATED', 'RTO_IN_TRANSIT', 'RTO_DELIVERED', 'UNKNOWN') NOT NULL,
    `rank` TINYINT UNSIGNED NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `description` VARCHAR(240) NULL,
    `location` VARCHAR(120) NULL,
    `occurred_at` DATETIME(3) NULL,
    `provider_date` CHAR(10) NULL,
    `ingested_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `provider_event_id` VARCHAR(128) NULL,
    `event_key` CHAR(64) NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `payload` JSON NOT NULL,

    INDEX `tracking_events_tenant_id_shipment_id_ingested_at_id_idx`(`tenant_id`, `shipment_id`, `ingested_at`, `id`),
    INDEX `tracking_events_shipment_id_rank_occurred_at_fingerprint_idx`(`shipment_id`, `rank`, `occurred_at`, `fingerprint`),
    UNIQUE INDEX `tracking_events_shipment_id_fingerprint_key`(`shipment_id`, `fingerprint`),
    UNIQUE INDEX `tracking_events_shipment_id_event_key_key`(`shipment_id`, `event_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tracking_attempts` (
    `id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `source` ENUM('POLL', 'WEBHOOK') NOT NULL,
    `job_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `outcome` VARCHAR(48) NOT NULL,
    `new_events` INTEGER NOT NULL DEFAULT 0,

    INDEX `tracking_attempts_provider_id_created_at_outcome_idx`(`provider_id`, `created_at`, `outcome`),
    INDEX `tracking_attempts_created_at_outcome_idx`(`created_at`, `outcome`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tracking_deliveries` (
    `id` CHAR(36) NOT NULL,
    `shipment_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `credential_id` CHAR(36) NOT NULL,
    `delivery_key` CHAR(64) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `payload` JSON NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processed_at` DATETIME(3) NULL,
    `outcome` VARCHAR(48) NULL,

    UNIQUE INDEX `tracking_deliveries_credential_id_delivery_key_key`(`credential_id`, `delivery_key`),
    UNIQUE INDEX `tracking_deliveries_credential_id_digest_key`(`credential_id`, `digest`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tracking_provider_meters` (
    `provider_id` CHAR(36) NOT NULL,
    `environment` ENUM('SANDBOX', 'LIVE') NOT NULL,
    `window_minute` BIGINT NOT NULL DEFAULT 0,
    `polls` INTEGER NOT NULL DEFAULT 0,
    `invalid_webhooks` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`provider_id`, `environment`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `tracking_syncs` ADD CONSTRAINT `tracking_syncs_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `shipments`(`tenant_id`, `provider_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tracking_events` ADD CONSTRAINT `tracking_events_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `tracking_syncs`(`tenant_id`, `provider_id`, `shipment_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tracking_attempts` ADD CONSTRAINT `tracking_attempts_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `tracking_syncs`(`tenant_id`, `provider_id`, `shipment_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tracking_deliveries` ADD CONSTRAINT `tracking_deliveries_tenant_id_provider_id_shipment_id_fkey` FOREIGN KEY (`tenant_id`, `provider_id`, `shipment_id`) REFERENCES `tracking_syncs`(`tenant_id`, `provider_id`, `shipment_id`) ON DELETE CASCADE ON UPDATE CASCADE;


INSERT INTO schema_baselines (id) VALUES (8);
