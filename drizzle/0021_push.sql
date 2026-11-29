CREATE TABLE `push_digest` (
	`user_id` varchar(36) NOT NULL,
	`sent_at` timestamp(3) NOT NULL,
	CONSTRAINT `push_digest_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
CREATE TABLE `push_subscription` (
	`id` varchar(22) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`endpoint` text NOT NULL,
	`endpoint_hash` char(64) NOT NULL,
	`p256dh` varchar(200) NOT NULL,
	`auth` varchar(100) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `push_subscription_id` PRIMARY KEY(`id`),
	CONSTRAINT `push_subscription_endpoint_uq` UNIQUE(`endpoint_hash`)
);
--> statement-breakpoint
ALTER TABLE `push_digest` ADD CONSTRAINT `push_digest_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `push_subscription` ADD CONSTRAINT `push_subscription_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `push_subscription_user_idx` ON `push_subscription` (`user_id`);