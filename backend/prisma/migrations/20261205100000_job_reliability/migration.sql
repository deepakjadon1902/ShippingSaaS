-- Phase 21: additive job execution metadata, attempt history and recurring schedules.
-- Existing billing_jobs rows are preserved and remain compatible with legacy workers.

ALTER TABLE `billing_jobs`
  MODIFY `state` ENUM('QUEUED','CLAIMED','RUNNING','RETRY_WAIT','FAILED','DONE','DEAD','DEAD_LETTER','CANCELLED') NOT NULL DEFAULT 'QUEUED';

ALTER TABLE `billing_jobs`
  ADD COLUMN `queue` ENUM('GENERAL','TRACKING') NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN `correlation_id` CHAR(36) NULL,
  ADD COLUMN `schedule_id` CHAR(36) NULL,
  ADD COLUMN `worker_id` VARCHAR(120) NULL,
  ADD COLUMN `claimed_at` DATETIME(3) NULL,
  ADD COLUMN `started_at` DATETIME(3) NULL,
  ADD COLUMN `completed_at` DATETIME(3) NULL,
  ADD COLUMN `failed_at` DATETIME(3) NULL,
  ADD COLUMN `max_attempts` INT NOT NULL DEFAULT 8,
  ADD COLUMN `backoff_seconds` INT NOT NULL DEFAULT 30,
  ADD COLUMN `payload_version` INT NOT NULL DEFAULT 1,
  ADD COLUMN `payload` JSON NULL,
  ADD COLUMN `last_failure_class` VARCHAR(24) NULL,
  ADD COLUMN `created_at` DATETIME(3) NULL;

UPDATE `billing_jobs` SET `correlation_id` = `id` WHERE `correlation_id` IS NULL;
UPDATE `billing_jobs` SET `created_at` = `updated_at` WHERE `created_at` IS NULL;

ALTER TABLE `billing_jobs`
  MODIFY `correlation_id` CHAR(36) NOT NULL,
  MODIFY `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

CREATE TABLE `billing_job_attempts` (
  `id` CHAR(36) NOT NULL,
  `job_id` CHAR(36) NOT NULL,
  `attempt` INT NOT NULL,
  `worker_id` VARCHAR(120) NOT NULL,
  `claim_token` CHAR(36) NULL,
  `correlation_id` CHAR(36) NOT NULL,
  `started_at` DATETIME(3) NOT NULL,
  `finished_at` DATETIME(3) NULL,
  `duration_ms` INT NULL,
  `outcome` VARCHAR(32) NULL,
  `retryable` BOOLEAN NOT NULL DEFAULT FALSE,
  `error_code` VARCHAR(48) NULL,
  `error_message` VARCHAR(160) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `billing_job_attempts_job_id_attempt_key` (`job_id`,`attempt`),
  KEY `billing_job_attempts_job_id_started_at_id_idx` (`job_id`,`started_at`,`id`),
  KEY `billing_job_attempts_worker_id_started_at_idx` (`worker_id`,`started_at`),
  CONSTRAINT `billing_job_attempts_job_id_fkey` FOREIGN KEY (`job_id`) REFERENCES `billing_jobs` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `automation_schedules` (
  `id` CHAR(36) NOT NULL,
  `key` VARCHAR(120) NOT NULL,
  `kind` ENUM('CHECKOUT','WEBHOOK','LIFECYCLE','ORDER_IMPORT','COURIER_OPERATION','COURIER_QUOTE','COURIER_HEALTH','TRACKING_POLL','TRACKING_WEBHOOK','LABEL_GENERATE','FINANCIAL_RECONCILIATION','FINANCIAL_IMPORT','FINANCIAL_STALE','NOTIFICATION_DISPATCH','EMAIL_DELIVERY','EMAIL_STALE','TRACKING_SWEEP') NOT NULL,
  `timezone` VARCHAR(64) NOT NULL,
  `cron` VARCHAR(32) NOT NULL,
  `enabled` BOOLEAN NOT NULL DEFAULT TRUE,
  `next_run_at` DATETIME(3) NOT NULL,
  `last_run_at` DATETIME(3) NULL,
  `last_outcome` VARCHAR(32) NULL,
  `last_error` VARCHAR(160) NULL,
  `catch_up_limit` INT NOT NULL DEFAULT 1,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `automation_schedules_key_key` (`key`),
  KEY `automation_schedules_enabled_next_run_at_id_idx` (`enabled`,`next_run_at`,`id`),
  KEY `automation_schedules_kind_enabled_next_run_at_idx` (`kind`,`enabled`,`next_run_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `billing_jobs`
  ADD KEY `billing_jobs_queue_state_run_at_id_idx` (`queue`,`state`,`run_at`,`id`),
  ADD KEY `billing_jobs_correlation_id_idx` (`correlation_id`),
  ADD KEY `billing_jobs_schedule_id_run_at_idx` (`schedule_id`,`run_at`),
  ADD CONSTRAINT `billing_jobs_schedule_id_fkey` FOREIGN KEY (`schedule_id`) REFERENCES `automation_schedules` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
