-- Phase 20: merchant profile, operational preferences, branding and platform defaults.
ALTER TABLE `tenants`
  ADD COLUMN `legal_name` VARCHAR(160) NULL,
  ADD COLUMN `address_line_1` VARCHAR(200) NULL,
  ADD COLUMN `address_line_2` VARCHAR(200) NULL,
  ADD COLUMN `city` VARCHAR(100) NULL,
  ADD COLUMN `region` VARCHAR(100) NULL,
  ADD COLUMN `postal_code` VARCHAR(20) NULL,
  ADD COLUMN `country` VARCHAR(80) NULL,
  ADD COLUMN `website` VARCHAR(240) NULL,
  ADD COLUMN `description` VARCHAR(600) NULL,
  ADD COLUMN `tax_id` VARCHAR(32) NULL;

CREATE TABLE `tenant_settings` (
  `tenant_id` CHAR(36) NOT NULL,
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  `date_format` VARCHAR(24) NOT NULL DEFAULT 'DD/MM/YYYY',
  `time_format` VARCHAR(8) NOT NULL DEFAULT '24h',
  `currency` CHAR(3) NOT NULL DEFAULT 'INR',
  `weight_unit` VARCHAR(8) NOT NULL DEFAULT 'kg',
  `dimension_unit` VARCHAR(8) NOT NULL DEFAULT 'cm',
  `default_package_length` INT NULL,
  `default_package_width` INT NULL,
  `default_package_height` INT NULL,
  `default_package_weight` INT NULL,
  `default_label_format` VARCHAR(16) NOT NULL DEFAULT 'A4',
  `default_order_filter` VARCHAR(24) NOT NULL DEFAULT 'ALL',
  `default_shipment_filter` VARCHAR(24) NOT NULL DEFAULT 'ALL',
  `brand_display_name` VARCHAR(160) NULL,
  `brand_primary_color` CHAR(7) NULL,
  `brand_secondary_color` CHAR(7) NULL,
  `revision` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`),
  CONSTRAINT `tenant_settings_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_settings` (
  `id` VARCHAR(16) NOT NULL DEFAULT 'default',
  `display_name` VARCHAR(160) NOT NULL DEFAULT 'BrajMart Shipping',
  `support_email` VARCHAR(254) NULL,
  `support_phone` VARCHAR(16) NULL,
  `default_timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  `default_locale` VARCHAR(16) NOT NULL DEFAULT 'en-IN',
  `default_currency` CHAR(3) NOT NULL DEFAULT 'INR',
  `default_weight_unit` VARCHAR(8) NOT NULL DEFAULT 'kg',
  `default_dimension_unit` VARCHAR(8) NOT NULL DEFAULT 'cm',
  `max_import_rows` INT NOT NULL DEFAULT 5000,
  `max_support_cases_page` INT NOT NULL DEFAULT 50,
  `maintenance_mode` BOOLEAN NOT NULL DEFAULT false,
  `maintenance_message` VARCHAR(300) NULL,
  `operational_notifications` BOOLEAN NOT NULL DEFAULT true,
  `revision` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
