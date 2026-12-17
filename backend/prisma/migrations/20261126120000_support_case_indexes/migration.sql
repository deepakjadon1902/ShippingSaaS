-- Phase 19 follow-up: add the supporting indexes declared by the support schema.
CREATE INDEX `support_cases_created_by_id_idx` ON `support_cases`(`created_by_id`);
CREATE INDEX `support_case_messages_author_id_idx` ON `support_case_messages`(`author_id`);
CREATE INDEX `support_case_messages_case_id_idx` ON `support_case_messages`(`case_id`);
CREATE INDEX `support_case_events_actor_id_idx` ON `support_case_events`(`actor_id`);
CREATE INDEX `support_case_events_case_id_idx` ON `support_case_events`(`case_id`);
