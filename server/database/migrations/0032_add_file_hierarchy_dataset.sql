ALTER TABLE `files` ADD `hierarchy_dataset_id` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_files_hierarchy_dataset` ON `files` (`hierarchy_dataset_id`);
