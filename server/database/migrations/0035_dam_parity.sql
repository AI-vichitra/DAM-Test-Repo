ALTER TABLE `asset_collections` ADD `company_id` text;
--> statement-breakpoint
ALTER TABLE `files` ADD `version` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
CREATE TABLE `file_versions` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `file_id` text NOT NULL,
  `version` integer NOT NULL,
  `storage_path` text NOT NULL,
  `size` integer NOT NULL,
  `content_type` text NOT NULL,
  `created_by` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `file_versions_file_version_unique` ON `file_versions` (`file_id`,`version`);
--> statement-breakpoint
CREATE INDEX `idx_file_versions_org_file` ON `file_versions` (`organization_id`,`file_id`);
--> statement-breakpoint
CREATE TABLE `asset_shares` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `resource_type` text NOT NULL,
  `resource_id` text NOT NULL,
  `target_user_id` text NOT NULL,
  `role` text DEFAULT 'view' NOT NULL,
  `created_by` text NOT NULL,
  `expires_at` text,
  `revoked_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_asset_shares_target` ON `asset_shares` (`organization_id`,`target_user_id`);
--> statement-breakpoint
CREATE INDEX `idx_asset_shares_resource` ON `asset_shares` (`organization_id`,`resource_type`,`resource_id`);
--> statement-breakpoint
CREATE TABLE `asset_share_links` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `resource_type` text NOT NULL,
  `resource_id` text NOT NULL,
  `token` text NOT NULL,
  `password_hash` text,
  `allow_download` integer DEFAULT 1 NOT NULL,
  `expires_at` text NOT NULL,
  `revoked_at` text,
  `created_by` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_share_links_token_unique` ON `asset_share_links` (`token`);
--> statement-breakpoint
CREATE INDEX `idx_asset_share_links_org_resource` ON `asset_share_links` (`organization_id`,`resource_type`,`resource_id`);
--> statement-breakpoint
CREATE TABLE `client_groups` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `name` text NOT NULL,
  `slug` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `client_groups_org_slug_unique` ON `client_groups` (`organization_id`,`slug`);
--> statement-breakpoint
CREATE INDEX `idx_client_groups_org` ON `client_groups` (`organization_id`);
--> statement-breakpoint
ALTER TABLE `org_hierarchy_nodes` ADD `client_group_id` text;
