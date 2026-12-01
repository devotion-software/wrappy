ALTER TABLE `santa_member` ADD `seen_at` timestamp(3);--> statement-breakpoint
-- Existing members count as joined, except accounts an organiser made that have never signed in.
UPDATE `santa_member` SET `seen_at` = `joined_at` WHERE EXISTS (SELECT 1 FROM `session` WHERE `session`.`user_id` = `santa_member`.`user_id`);
