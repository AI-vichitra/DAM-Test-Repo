ALTER TABLE `asset_shares` ADD `target_type` text DEFAULT 'user' NOT NULL;
--> statement-breakpoint
ALTER TABLE `asset_share_links` ADD `view_count` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `asset_share_links` ADD `download_count` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `file_versions` ADD `file_name` text;
--> statement-breakpoint
ALTER TABLE `file_versions` ADD `md5` text;
--> statement-breakpoint
ALTER TABLE `file_versions` ADD `note` text;
--> statement-breakpoint
CREATE TABLE `asset_groups` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `name` text NOT NULL,
  `description` text DEFAULT '' NOT NULL,
  `created_by` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_groups_org_name_unique` ON `asset_groups` (`organization_id`,`name`);
--> statement-breakpoint
CREATE INDEX `idx_asset_groups_org` ON `asset_groups` (`organization_id`);
--> statement-breakpoint
CREATE TABLE `asset_group_members` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `group_id` text NOT NULL,
  `user_id` text NOT NULL,
  `added_by` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_group_members_group_user_unique` ON `asset_group_members` (`group_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `idx_asset_group_members_user` ON `asset_group_members` (`organization_id`,`user_id`);
