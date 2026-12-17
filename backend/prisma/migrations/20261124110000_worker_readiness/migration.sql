CREATE TABLE `worker_heartbeats` (
    `queue` ENUM('GENERAL', 'TRACKING') NOT NULL,
    `completed_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`queue`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO schema_baselines (id) VALUES (10);
