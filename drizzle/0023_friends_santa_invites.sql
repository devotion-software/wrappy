CREATE TABLE `friend` (
	`user_id` varchar(36) NOT NULL,
	`friend_id` varchar(36) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `friend_user_id_friend_id_pk` PRIMARY KEY(`user_id`,`friend_id`)
);
--> statement-breakpoint
CREATE TABLE `santa_invite` (
	`id` varchar(22) NOT NULL,
	`santa_id` varchar(22) NOT NULL,
	`email` varchar(255) NOT NULL,
	`user_id` varchar(36),
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `santa_invite_id` PRIMARY KEY(`id`),
	CONSTRAINT `santa_invite_santa_email_uq` UNIQUE(`santa_id`,`email`)
);
--> statement-breakpoint
ALTER TABLE `santa_member` ADD `address_by_organiser` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `friend` ADD CONSTRAINT `friend_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `friend` ADD CONSTRAINT `friend_friend_id_user_id_fk` FOREIGN KEY (`friend_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `santa_invite` ADD CONSTRAINT `santa_invite_santa_id_santa_id_fk` FOREIGN KEY (`santa_id`) REFERENCES `santa`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `santa_invite` ADD CONSTRAINT `santa_invite_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `friend_friend_idx` ON `friend` (`friend_id`);--> statement-breakpoint
CREATE INDEX `santa_invite_email_idx` ON `santa_invite` (`email`);