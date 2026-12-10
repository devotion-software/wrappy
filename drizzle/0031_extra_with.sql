CREATE TABLE `list_extra_with` (
	`extra_id` varchar(22) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	CONSTRAINT `list_extra_with_extra_id_user_id_pk` PRIMARY KEY(`extra_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `list_extra_with` ADD CONSTRAINT `list_extra_with_extra_id_list_extra_id_fk` FOREIGN KEY (`extra_id`) REFERENCES `list_extra`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `list_extra_with` ADD CONSTRAINT `list_extra_with_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `list_extra_with_user_idx` ON `list_extra_with` (`user_id`);