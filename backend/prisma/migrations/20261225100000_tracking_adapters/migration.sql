-- Tracking adapters are intentionally limited to polling. Provider enablement remains a platform-admin decision.
-- Delhivery uses tenant-encrypted credentials. TrackCourier/India Post/Shree Maruti use the backend-only
-- TrackCourier aggregator key when configured; no carrier secret is stored in tenant data for that path.
INSERT INTO `courier_capabilities` (`provider_id`, `kind`, `verified_at`, `reference`, `enabled`)
SELECT `id`, 'TRACKING', UTC_TIMESTAMP(3), 'tracking-adapters: b2c-track-v1 / trackcourier-v1', TRUE
FROM `courier_providers`
WHERE `code` IN ('delhivery', 'trackcourier', 'india-post', 'shree-maruti', 'dtdc', 'blue-dart')
ON DUPLICATE KEY UPDATE
  `reference` = VALUES(`reference`), `enabled` = TRUE, `verified_at` = VALUES(`verified_at`);
