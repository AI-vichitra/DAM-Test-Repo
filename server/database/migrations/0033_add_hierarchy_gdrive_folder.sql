ALTER TABLE `org_hierarchy_nodes` ADD `gdrive_folder_id` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_org_hierarchy_gdrive_folder` ON `org_hierarchy_nodes` (`gdrive_folder_id`);
