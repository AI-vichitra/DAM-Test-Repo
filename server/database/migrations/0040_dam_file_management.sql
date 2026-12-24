CREATE TABLE `hierarchy_naming_rules` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `vertical_id` text,
  `template` text NOT NULL,
  `max_description_len` integer DEFAULT 60 NOT NULL,
  `enforce` integer DEFAULT 1 NOT NULL,
  `updated_by` text,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_hierarchy_naming_org_vertical` ON `hierarchy_naming_rules` (`organization_id`,`vertical_id`);
--> statement-breakpoint
ALTER TABLE `organizations` ADD `trash_retention_days` integer DEFAULT 30 NOT NULL;
--> statement-breakpoint
ALTER TABLE `organizations` ADD `max_upload_bytes` integer DEFAULT 5368709120 NOT NULL;
