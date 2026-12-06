CREATE TABLE `item_claim_with` (
	`item_id` varchar(22) NOT NULL,
	`claimer_id` varchar(36) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	CONSTRAINT `item_claim_with_item_id_claimer_id_user_id_pk` PRIMARY KEY(`item_id`,`claimer_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `item_claim_with` ADD CONSTRAINT `item_claim_with_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `item_claim_with` ADD CONSTRAINT `item_claim_with_claim_fk` FOREIGN KEY (`item_id`,`claimer_id`) REFERENCES `item_claim`(`item_id`,`user_id`) ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX `item_claim_with_user_idx` ON `item_claim_with` (`user_id`);