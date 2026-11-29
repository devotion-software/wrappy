CREATE TABLE `gift_budget` (
	`user_id` varchar(36) NOT NULL,
	`recipient_id` varchar(36) NOT NULL,
	`amount` decimal(10,2) NOT NULL,
	`currency` char(3) NOT NULL,
	`updated_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `gift_budget_user_id_recipient_id_pk` PRIMARY KEY(`user_id`,`recipient_id`)
);
--> statement-breakpoint
ALTER TABLE `gift_budget` ADD CONSTRAINT `gift_budget_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `gift_budget` ADD CONSTRAINT `gift_budget_recipient_id_user_id_fk` FOREIGN KEY (`recipient_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;