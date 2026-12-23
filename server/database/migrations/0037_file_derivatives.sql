ALTER TABLE `files` ADD `source_file_id` text;
--> statement-breakpoint
CREATE INDEX `idx_files_source_file` ON `files` (`organization_id`,`source_file_id`);
