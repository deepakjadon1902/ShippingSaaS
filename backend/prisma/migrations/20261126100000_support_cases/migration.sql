-- Phase 19: tenant-isolated support cases, messages and history.
CREATE TABLE `support_cases` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `reference` VARCHAR(32) NOT NULL,
    `idempotency_key` VARCHAR(180) NULL,
    `subject` VARCHAR(180) NOT NULL,
    `description` TEXT NOT NULL,
    `category` VARCHAR(48) NOT NULL,
    `subcategory` VARCHAR(80) NULL,
    `priority` ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT') NOT NULL DEFAULT 'NORMAL',
    `severity` ENUM('LOW', 'NORMAL', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'NORMAL',
    `status` ENUM('OPEN', 'TRIAGED', 'IN_PROGRESS', 'WAITING_FOR_MERCHANT', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `created_by_id` CHAR(36) NOT NULL,
    `assigned_to_id` CHAR(36) NULL,
    `related_order_id` CHAR(36) NULL,
    `related_shipment_id` CHAR(36) NULL,
    `related_awb` VARCHAR(96) NULL,
    `related_payment_id` VARCHAR(64) NULL,
    `related_invoice_id` VARCHAR(64) NULL,
    `related_settlement_id` CHAR(36) NULL,
    `resolution_summary` TEXT NULL,
    `closure_reason` VARCHAR(300) NULL,
    `reopen_reason` VARCHAR(300) NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `resolved_at` DATETIME(3) NULL,
    `closed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `support_cases_reference_key`(`reference`),
    UNIQUE INDEX `support_cases_idempotency_key_key`(`idempotency_key`),
    INDEX `support_cases_tenant_id_status_priority_updated_at_id_idx`(`tenant_id`, `status`, `priority`, `updated_at`, `id`),
    INDEX `support_cases_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    INDEX `support_cases_assigned_to_id_status_updated_at_id_idx`(`assigned_to_id`, `status`, `updated_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_case_messages` (
    `id` CHAR(36) NOT NULL,
    `case_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `author_id` CHAR(36) NOT NULL,
    `visibility` ENUM('MERCHANT', 'INTERNAL') NOT NULL DEFAULT 'MERCHANT',
    `body` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `support_case_messages_tenant_id_case_id_created_at_id_idx`(`tenant_id`, `case_id`, `created_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_case_events` (
    `id` CHAR(36) NOT NULL,
    `case_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `actor_id` CHAR(36) NULL,
    `request_id` CHAR(36) NOT NULL,
    `action` VARCHAR(48) NOT NULL,
    `from_status` ENUM('OPEN', 'TRIAGED', 'IN_PROGRESS', 'WAITING_FOR_MERCHANT', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED', 'CLOSED') NULL,
    `to_status` ENUM('OPEN', 'TRIAGED', 'IN_PROGRESS', 'WAITING_FOR_MERCHANT', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED', 'CLOSED') NULL,
    `detail` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `support_case_events_tenant_id_case_id_created_at_id_idx`(`tenant_id`, `case_id`, `created_at`, `id`),
    INDEX `support_case_events_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `support_cases` ADD CONSTRAINT `support_cases_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_cases` ADD CONSTRAINT `support_cases_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `support_cases` ADD CONSTRAINT `support_cases_assigned_to_id_fkey` FOREIGN KEY (`assigned_to_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `support_case_messages` ADD CONSTRAINT `support_case_messages_case_id_fkey` FOREIGN KEY (`case_id`) REFERENCES `support_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_case_messages` ADD CONSTRAINT `support_case_messages_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_case_messages` ADD CONSTRAINT `support_case_messages_author_id_fkey` FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `support_case_events` ADD CONSTRAINT `support_case_events_case_id_fkey` FOREIGN KEY (`case_id`) REFERENCES `support_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_case_events` ADD CONSTRAINT `support_case_events_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `support_case_events` ADD CONSTRAINT `support_case_events_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
