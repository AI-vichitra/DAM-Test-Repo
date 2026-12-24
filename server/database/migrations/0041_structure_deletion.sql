CREATE TABLE `structure_delete_challenges` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `user_id` text NOT NULL,
  `node_id` text NOT NULL,
  `code_hash` text NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `expires_at` text NOT NULL,
  `consumed_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_structure_delete_challenges_user` ON `structure_delete_challenges` (`organization_id`,`user_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `structure_deletions` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `root_node_id` text NOT NULL,
  `node_type` text NOT NULL,
  `name` text NOT NULL,
  `path` text NOT NULL,
  `parent_id` text,
  `bucket_name` text DEFAULT 'org' NOT NULL,
  `root_folder_id` text,
  `nodes_json` text NOT NULL,
  `file_ids_json` text NOT NULL,
  `counts_json` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL,
  `deleted_by` text NOT NULL,
  `deleted_at` text NOT NULL,
  `restored_by` text,
  `restored_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_structure_deletions_org_status` ON `structure_deletions` (`organization_id`,`status`);
