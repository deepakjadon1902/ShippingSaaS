CREATE INDEX `merchant_order_events_tenant_id_created_at_idx` ON `merchant_order_events`(`tenant_id`, `created_at`);
CREATE INDEX `tracking_syncs_tenant_id_status_status_at_idx` ON `tracking_syncs`(`tenant_id`, `status`, `status_at`);
CREATE INDEX `tracking_events_tenant_id_occurred_at_id_idx` ON `tracking_events`(`tenant_id`, `occurred_at`, `id`);
