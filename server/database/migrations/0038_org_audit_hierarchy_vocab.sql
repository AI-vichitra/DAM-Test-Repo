ALTER TABLE `org_hierarchy_nodes` ADD `account_owner_email` text;
--> statement-breakpoint
ALTER TABLE `org_hierarchy_nodes` ADD `contract_ref` text;
--> statement-breakpoint
ALTER TABLE `org_hierarchy_nodes` ADD `start_date` text;
--> statement-breakpoint
ALTER TABLE `org_hierarchy_nodes` ADD `end_date` text;
--> statement-breakpoint
ALTER TABLE `org_hierarchy_nodes` ADD `restricted` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `hierarchy_dataset_vocabulary` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `vertical_id` text NOT NULL,
  `value` text NOT NULL,
  `label` text NOT NULL,
  `active` integer DEFAULT 1 NOT NULL,
  `sort_order` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hierarchy_dataset_vocabulary_org_vertical_value_unique` ON `hierarchy_dataset_vocabulary` (`organization_id`,`vertical_id`,`value`);
--> statement-breakpoint
CREATE INDEX `idx_hierarchy_vocab_vertical` ON `hierarchy_dataset_vocabulary` (`organization_id`,`vertical_id`);
--> statement-breakpoint
CREATE TABLE `organization_audit_logs` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `actor_user_id` text,
  `action` text NOT NULL,
  `resource_type` text NOT NULL,
  `resource_id` text,
  `resource_name` text,
  `details` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_org_audit_org_created` ON `organization_audit_logs` (`organization_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_org_audit_actor` ON `organization_audit_logs` (`organization_id`,`actor_user_id`);
--> statement-breakpoint
ALTER TABLE `files` ADD `description` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `files` ADD `author_id` text;
--> statement-breakpoint
ALTER TABLE `files` ADD `custodian_id` text;
--> statement-breakpoint
UPDATE `files` SET `description` = COALESCE(json_extract(`custom_metadata`, '$.description'), '') WHERE `custom_metadata` IS NOT NULL;
--> statement-breakpoint
UPDATE `files` SET `author_id` = `user_id`, `custodian_id` = `user_id` WHERE `author_id` IS NULL;
