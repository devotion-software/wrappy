CREATE TABLE `activity_seen` (
	`user_id` varchar(36) NOT NULL,
	`seen_at` timestamp(3) NOT NULL,
	CONSTRAINT `activity_seen_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
ALTER TABLE `activity_seen` ADD CONSTRAINT `activity_seen_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;