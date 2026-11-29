CREATE TABLE `profile_about` (
	`user_id` varchar(36) NOT NULL,
	`sizes` varchar(300),
	`colours` varchar(200),
	`likes` text,
	`avoid` text,
	`birthday` char(5),
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `profile_about_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
ALTER TABLE `profile_about` ADD CONSTRAINT `profile_about_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;