ALTER TABLE `list_extra` ADD `claimer_id` varchar(36);--> statement-breakpoint
ALTER TABLE `list_extra` ADD `status` enum('buying','bought');--> statement-breakpoint
ALTER TABLE `list_extra` ADD CONSTRAINT `list_extra_claimer_id_user_id_fk` FOREIGN KEY (`claimer_id`) REFERENCES `user`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Everything added before ideas existed was "something I got": its adder bought it.
UPDATE `list_extra` SET `claimer_id` = `user_id`, `status` = 'bought';
