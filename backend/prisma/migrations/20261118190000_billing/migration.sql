-- AlterTable
ALTER TABLE `onboarding_plans` ADD COLUMN `annual_amount` INTEGER NULL,
    ADD COLUMN `billing_currency` CHAR(3) NOT NULL DEFAULT 'INR',
    ADD COLUMN `billing_enabled` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `billing_features` JSON NULL,
    ADD COLUMN `billing_revision` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `grace_days` INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN `monthly_amount` INTEGER NULL,
    ADD COLUMN `tax_basis_points` INTEGER NULL;

-- CreateTable
CREATE TABLE `business_subscriptions` (
    `tenant_id` CHAR(36) NOT NULL,
    `state` ENUM('PENDING_PAYMENT', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED', 'SUSPENDED') NOT NULL DEFAULT 'PENDING_PAYMENT',
    `hold` ENUM('ADMIN', 'REFUND') NULL,
    `current_checkout_id` CHAR(36) NULL,
    `period_start` DATETIME(3) NULL,
    `period_end` DATETIME(3) NULL,
    `grace_until` DATETIME(3) NULL,
    `renewal_failed_at` DATETIME(3) NULL,
    `cancel_at_end` BOOLEAN NOT NULL DEFAULT false,
    `cancelled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `business_subscriptions_state_tenant_id_idx`(`state`, `tenant_id`),
    PRIMARY KEY (`tenant_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `billing_checkouts` (
    `id` CHAR(36) NOT NULL,
    `tenant_id` CHAR(36) NOT NULL,
    `open_tenant_id` CHAR(36) NULL,
    `command_key` CHAR(36) NOT NULL,
    `receipt` VARCHAR(40) NOT NULL,
    `order_id` VARCHAR(64) NULL,
    `state` ENUM('CREATING', 'OPEN', 'CONFIRMING', 'FAILED', 'PAID', 'NEEDS_REVIEW') NOT NULL DEFAULT 'CREATING',
    `plan_id` CHAR(36) NOT NULL,
    `plan_name` VARCHAR(80) NOT NULL,
    `plan_revision` INTEGER NOT NULL,
    `service_limit` INTEGER NOT NULL,
    `features` JSON NOT NULL,
    `interval` ENUM('MONTHLY', 'ANNUAL') NOT NULL,
    `currency` CHAR(3) NOT NULL,
    `amount` INTEGER NOT NULL,
    `tax_amount` INTEGER NULL,
    `grace_days` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `billing_checkouts_open_tenant_id_key`(`open_tenant_id`),
    UNIQUE INDEX `billing_checkouts_receipt_key`(`receipt`),
    UNIQUE INDEX `billing_checkouts_order_id_key`(`order_id`),
    INDEX `billing_checkouts_tenant_id_id_idx`(`tenant_id`, `id`),
    UNIQUE INDEX `billing_checkouts_tenant_id_command_key_key`(`tenant_id`, `command_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `billing_payments` (
    `id` CHAR(36) NOT NULL,
    `checkout_id` CHAR(36) NOT NULL,
    `provider_id` VARCHAR(64) NOT NULL,
    `state` ENUM('PENDING', 'FAILED', 'CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED') NOT NULL,
    `refunded_amount` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `billing_payments_provider_id_key`(`provider_id`),
    INDEX `billing_payments_state_id_idx`(`state`, `id`),
    INDEX `billing_payments_checkout_id_id_idx`(`checkout_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `billing_invoices` (
    `id` CHAR(36) NOT NULL,
    `number` VARCHAR(40) NOT NULL,
    `checkout_id` CHAR(36) NOT NULL,
    `payment_id` CHAR(36) NOT NULL,
    `state` ENUM('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') NOT NULL DEFAULT 'PAID',
    `period_start` DATETIME(3) NOT NULL,
    `period_end` DATETIME(3) NOT NULL,
    `issued_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `billing_invoices_number_key`(`number`),
    UNIQUE INDEX `billing_invoices_checkout_id_key`(`checkout_id`),
    UNIQUE INDEX `billing_invoices_payment_id_key`(`payment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `billing_webhooks` (
    `id` CHAR(36) NOT NULL,
    `provider_event_id` VARCHAR(128) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `kind` VARCHAR(64) NOT NULL,
    `payment_id` VARCHAR(64) NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processed_at` DATETIME(3) NULL,
    `outcome` VARCHAR(48) NULL,

    UNIQUE INDEX `billing_webhooks_provider_event_id_key`(`provider_event_id`),
    UNIQUE INDEX `billing_webhooks_digest_key`(`digest`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `billing_jobs` (
    `id` CHAR(36) NOT NULL,
    `kind` ENUM('CHECKOUT', 'WEBHOOK', 'LIFECYCLE') NOT NULL,
    `subject_id` CHAR(36) NOT NULL,
    `dedupe_key` VARCHAR(120) NOT NULL,
    `state` ENUM('QUEUED', 'RUNNING', 'DONE', 'DEAD') NOT NULL DEFAULT 'QUEUED',
    `run_at` DATETIME(3) NOT NULL,
    `lease_until` DATETIME(3) NULL,
    `claim_token` CHAR(36) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `last_error` VARCHAR(48) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `billing_jobs_dedupe_key_key`(`dedupe_key`),
    INDEX `billing_jobs_state_run_at_id_idx`(`state`, `run_at`, `id`),
    INDEX `billing_jobs_state_lease_until_id_idx`(`state`, `lease_until`, `id`),
    INDEX `billing_jobs_kind_subject_id_idx`(`kind`, `subject_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `business_subscriptions` ADD CONSTRAINT `business_subscriptions_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `billing_checkouts` ADD CONSTRAINT `billing_checkouts_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `business_subscriptions`(`tenant_id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `billing_checkouts` ADD CONSTRAINT `billing_checkouts_plan_id_fkey` FOREIGN KEY (`plan_id`) REFERENCES `onboarding_plans`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `billing_payments` ADD CONSTRAINT `billing_payments_checkout_id_fkey` FOREIGN KEY (`checkout_id`) REFERENCES `billing_checkouts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `billing_invoices` ADD CONSTRAINT `billing_invoices_checkout_id_fkey` FOREIGN KEY (`checkout_id`) REFERENCES `billing_checkouts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `billing_invoices` ADD CONSTRAINT `billing_invoices_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `billing_payments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO schema_baselines (id) VALUES (5);
