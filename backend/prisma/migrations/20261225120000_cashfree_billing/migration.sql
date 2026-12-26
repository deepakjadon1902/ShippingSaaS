ALTER TABLE `billing_checkouts`
  ADD COLUMN `payment_session_id` VARCHAR(2048) NULL;

ALTER TABLE `billing_webhooks`
  ADD COLUMN `provider_order_id` VARCHAR(64) NULL;
