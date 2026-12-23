CREATE TABLE IF NOT EXISTS `org_hierarchy_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`node_type` text NOT NULL,
	`name` text NOT NULL,
	`parent_id` text,
	`folder_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`metadata` text,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_org_hierarchy_org_parent` ON `org_hierarchy_nodes` (`organization_id`,`parent_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_org_hierarchy_org_type` ON `org_hierarchy_nodes` (`organization_id`,`node_type`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_org_hierarchy_folder` ON `org_hierarchy_nodes` (`folder_id`);
