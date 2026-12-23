CREATE TABLE `gdrive_version_notes` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `file_id` text NOT NULL,
  `revision_id` text NOT NULL,
  `note` text NOT NULL,
  `created_by` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gdrive_version_notes_org_file_revision_unique` ON `gdrive_version_notes` (`organization_id`,`file_id`,`revision_id`);
--> statement-breakpoint
CREATE INDEX `idx_gdrive_version_notes_file` ON `gdrive_version_notes` (`organization_id`,`file_id`);
