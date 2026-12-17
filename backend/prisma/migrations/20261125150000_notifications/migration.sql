-- Phase 17: durable tenant-scoped notifications and email delivery evidence.
ALTER TABLE `billing_jobs` MODIFY `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE', 'ORDER_IMPORT', 'COURIER_OPERATION', 'COURIER_QUOTE', 'COURIER_HEALTH', 'TRACKING_POLL', 'TRACKING_WEBHOOK', 'LABEL_GENERATE', 'FINANCIAL_RECONCILIATION', 'FINANCIAL_IMPORT', 'FINANCIAL_STALE', 'NOTIFICATION_DISPATCH', 'EMAIL_DELIVERY', 'EMAIL_STALE') NOT NULL;

CREATE TABLE `notification_events` (
    `id` CHAR(36) NOT NULL,
    `event_key` VARCHAR(180) NOT NULL,
    `tenant_id` CHAR(36) NULL,
    `category` VARCHAR(32) NOT NULL,
    `kind` VARCHAR(80) NOT NULL,
    `payload` JSON NOT NULL,
    `state` ENUM('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `last_error` VARCHAR(120) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processed_at` DATETIME(3) NULL,
    UNIQUE INDEX `notification_events_event_key_key`(`event_key`),
    INDEX `notification_events_state_created_at_id_idx`(`state`, `created_at`, `id`),
    INDEX `notification_events_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notifications` (
    `id` CHAR(36) NOT NULL,
    `event_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NULL,
    `user_id` CHAR(36) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `body` VARCHAR(500) NOT NULL,
    `link` VARCHAR(240) NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `notifications_user_id_read_at_created_at_id_idx`(`user_id`, `read_at`, `created_at`, `id`),
    INDEX `notifications_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    UNIQUE INDEX `notifications_event_id_user_id_key`(`event_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notification_preferences` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NULL,
    `scope_key` VARCHAR(180) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `in_app_enabled` BOOLEAN NOT NULL DEFAULT true,
    `email_enabled` BOOLEAN NOT NULL DEFAULT true,
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `notification_preferences_scope_key_key`(`scope_key`),
    INDEX `notification_preferences_user_id_tenant_id_category_idx`(`user_id`, `tenant_id`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notification_emails` (
    `id` CHAR(36) NOT NULL,
    `event_id` CHAR(36) NULL,
    `notification_id` CHAR(36) NULL,
    `tenant_id` CHAR(36) NULL,
    `user_id` CHAR(36) NOT NULL,
    `template_key` VARCHAR(80) NOT NULL,
    `template_version` INTEGER NOT NULL,
    `recipient` VARCHAR(254) NOT NULL,
    `subject` VARCHAR(180) NOT NULL,
    `text_body` TEXT NOT NULL,
    `html_body` TEXT NOT NULL,
    `state` ENUM('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'SUPPRESSED', 'UNKNOWN') NOT NULL DEFAULT 'QUEUED',
    `provider_message_id` VARCHAR(160) NULL,
    `idempotency_key` VARCHAR(180) NOT NULL,
    `correlation_id` CHAR(36) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(3) NOT NULL,
    `last_error` VARCHAR(160) NULL,
    `queued_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sent_at` DATETIME(3) NULL,
    `delivered_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `notification_emails_idempotency_key_key`(`idempotency_key`),
    INDEX `notification_emails_state_next_attempt_at_id_idx`(`state`, `next_attempt_at`, `id`),
    INDEX `notification_emails_tenant_id_created_at_id_idx`(`tenant_id`, `created_at`, `id`),
    INDEX `notification_emails_user_id_created_at_id_idx`(`user_id`, `created_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notification_delivery_events` (
    `id` CHAR(36) NOT NULL,
    `provider_event_id` VARCHAR(180) NOT NULL,
    `email_id` CHAR(36) NULL,
    `state` ENUM('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'SUPPRESSED', 'UNKNOWN') NOT NULL,
    `occurred_at` DATETIME(3) NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `detail` JSON NULL,
    UNIQUE INDEX `notification_delivery_events_provider_event_id_key`(`provider_event_id`),
    INDEX `notification_delivery_events_email_id_received_at_id_idx`(`email_id`, `received_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notification_templates` (
    `id` CHAR(36) NOT NULL,
    `template_key` VARCHAR(80) NOT NULL,
    `version` INTEGER NOT NULL,
    `subject` VARCHAR(180) NOT NULL,
    `html_body` TEXT NOT NULL,
    `text_body` TEXT NOT NULL,
    `required_variables` JSON NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    INDEX `notification_templates_template_key_active_idx`(`template_key`, `active`),
    UNIQUE INDEX `notification_templates_template_key_version_key`(`template_key`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `notification_events` ADD CONSTRAINT `notification_events_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `notification_events`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notification_preferences` ADD CONSTRAINT `notification_preferences_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notification_preferences` ADD CONSTRAINT `notification_preferences_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notification_emails` ADD CONSTRAINT `notification_emails_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `notification_events`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `notification_emails` ADD CONSTRAINT `notification_emails_notification_id_fkey` FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `notification_emails` ADD CONSTRAINT `notification_emails_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notification_emails` ADD CONSTRAINT `notification_emails_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notification_delivery_events` ADD CONSTRAINT `notification_delivery_events_email_id_fkey` FOREIGN KEY (`email_id`) REFERENCES `notification_emails`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
