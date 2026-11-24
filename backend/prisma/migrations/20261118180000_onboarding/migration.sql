-- AlterTable
ALTER TABLE `platform_audit_events` ADD COLUMN `actor_role` ENUM('SUPER_ADMIN', 'SUPPORT_ADMIN') NULL;

-- CreateTable
CREATE TABLE `business_applications` (
    `tenant_id` CHAR(36) NOT NULL,
    `owner_id` CHAR(36) NOT NULL,
    `state` ENUM('REGISTERED', 'EMAIL_VERIFICATION', 'PENDING_APPROVAL', 'INFORMATION_REQUESTED', 'REJECTED', 'ADMIN_APPROVED', 'PLAN_ASSIGNED', 'SERVICES_ASSIGNED', 'PAYMENT_PENDING', 'ACTIVE') NOT NULL DEFAULT 'REGISTERED',
    `revision` INTEGER NOT NULL DEFAULT 0,
    `review_note` VARCHAR(600) NULL,
    `assigned_plan_id` CHAR(36) NULL,
    `plan_name` VARCHAR(80) NULL,
    `service_limit` INTEGER NULL,
    `submitted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `business_applications_state_tenant_id_idx`(`state`, `tenant_id`),
    PRIMARY KEY (`tenant_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- CreateTable
CREATE TABLE `business_application_submissions` (
    `tenant_id` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL,
    `submitted_by` CHAR(36) NOT NULL,
    `legal_name` VARCHAR(160) NOT NULL,
    `contact_name` VARCHAR(100) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `phone` VARCHAR(16) NOT NULL,
    `business_type` VARCHAR(40) NOT NULL,
    `address` VARCHAR(300) NOT NULL,
    `gstin` VARCHAR(15) NULL,
    `monthly_volume` INTEGER NOT NULL,
    `requested_plan_id` CHAR(36) NULL,
    `response` VARCHAR(600) NULL,
    `review_note` VARCHAR(600) NULL,
    `email_verified_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`tenant_id`, `revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- CreateTable
CREATE TABLE `onboarding_plans` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(220) NOT NULL,
    `proposed_monthly_price` DECIMAL(10, 2) NOT NULL,
    `service_limit` INTEGER NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `onboarding_plans_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- CreateTable
CREATE TABLE `courier_providers` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `courier_providers_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- CreateTable
CREATE TABLE `courier_capabilities` (
    `provider_id` CHAR(36) NOT NULL,
    `kind` ENUM('TRACKING', 'SERVICEABILITY', 'RATES', 'SHIPMENT_BOOKING', 'PICKUP', 'CANCELLATION', 'LABEL_RETRIEVAL', 'WEBHOOKS') NOT NULL,
    `verified_at` DATETIME(3) NOT NULL,
    `reference` VARCHAR(160) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY (`provider_id`, `kind`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- CreateTable
CREATE TABLE `tenant_courier_assignments` (
    `tenant_id` CHAR(36) NOT NULL,
    `provider_id` CHAR(36) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `tenant_courier_assignments_tenant_id_active_idx`(`tenant_id`, `active`),
    PRIMARY KEY (`tenant_id`, `provider_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- CreateTable
CREATE TABLE `onboarding_commands` (
    `tenant_id` CHAR(36) NOT NULL,
    `request_key` CHAR(36) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`tenant_id`, `request_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- AddForeignKey
ALTER TABLE `business_applications` ADD CONSTRAINT `business_applications_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `business_applications` ADD CONSTRAINT `business_applications_owner_id_fkey` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `business_applications` ADD CONSTRAINT `business_applications_assigned_plan_id_fkey` FOREIGN KEY (`assigned_plan_id`) REFERENCES `onboarding_plans`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `business_application_submissions` ADD CONSTRAINT `business_application_submissions_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `business_applications`(`tenant_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `business_application_submissions` ADD CONSTRAINT `business_application_submissions_submitted_by_fkey` FOREIGN KEY (`submitted_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `business_application_submissions` ADD CONSTRAINT `business_application_submissions_requested_plan_id_fkey` FOREIGN KEY (`requested_plan_id`) REFERENCES `onboarding_plans`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `courier_capabilities` ADD CONSTRAINT `courier_capabilities_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tenant_courier_assignments` ADD CONSTRAINT `tenant_courier_assignments_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tenant_courier_assignments` ADD CONSTRAINT `tenant_courier_assignments_provider_id_fkey` FOREIGN KEY (`provider_id`) REFERENCES `courier_providers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `onboarding_commands` ADD CONSTRAINT `onboarding_commands_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Internal plan proposals for onboarding. No published pricing or billing configuration.
INSERT INTO onboarding_plans (id, code, name, description, proposed_monthly_price, service_limit, enabled, updated_at) VALUES
  (UUID(), 'basic', 'Basic', 'An onboarding option for businesses using up to two courier services.', 599.00, 2, TRUE, UTC_TIMESTAMP(3)),
  (UUID(), 'growth', 'Growth', 'An onboarding option for businesses using up to three courier services.', 699.00, 3, TRUE, UTC_TIMESTAMP(3)),
  (UUID(), 'business', 'Business', 'An onboarding option for businesses using up to five courier services.', 899.00, 5, TRUE, UTC_TIMESTAMP(3));

-- Catalog identities only. Each provider starts disabled with no verified capabilities or credentials.
INSERT INTO courier_providers (id, code, name, enabled, updated_at) VALUES
  (UUID(), 'delhivery', 'Delhivery', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'dtdc', 'DTDC', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'shree-maruti', 'Shree Maruti', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'ekart', 'Ekart', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'shadowfax', 'Shadowfax', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'blue-dart', 'Blue Dart', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'india-post', 'India Post', FALSE, UTC_TIMESTAMP(3)),
  (UUID(), 'trackcourier', 'TrackCourier', FALSE, UTC_TIMESTAMP(3));

INSERT INTO schema_baselines (id) VALUES (4);
