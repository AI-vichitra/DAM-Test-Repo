CREATE TABLE `organization_migrations` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `name` text NOT NULL,
  `ran_at` text NOT NULL,
  `details` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_migrations_organization_id_name_unique` ON `organization_migrations` (`organization_id`,`name`);
