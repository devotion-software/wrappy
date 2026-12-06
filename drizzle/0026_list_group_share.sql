CREATE TABLE `list_group_share` (
	`list_id` varchar(22) NOT NULL,
	`group_id` varchar(22) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT (now()),
	CONSTRAINT `list_group_share_list_id_group_id_pk` PRIMARY KEY(`list_id`,`group_id`)
);
--> statement-breakpoint
ALTER TABLE `list_share` DROP FOREIGN KEY `list_share_group_id_friend_group_id_fk`;
--> statement-breakpoint
ALTER TABLE `list_group_share` ADD CONSTRAINT `list_group_share_list_id_list_id_fk` FOREIGN KEY (`list_id`) REFERENCES `list`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `list_group_share` ADD CONSTRAINT `list_group_share_group_id_friend_group_id_fk` FOREIGN KEY (`group_id`) REFERENCES `friend_group`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `list_group_share_group_idx` ON `list_group_share` (`group_id`);--> statement-breakpoint
ALTER TABLE `list_share` ADD CONSTRAINT `list_share_group_id_friend_group_id_fk` FOREIGN KEY (`group_id`) REFERENCES `friend_group`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Lists already shared with a group stay shared with it, now including anyone who joins later.
INSERT INTO `list_group_share` (`list_id`, `group_id`, `created_at`)
SELECT `list_id`, `group_id`, MIN(`created_at`) FROM `list_share` WHERE `group_id` IS NOT NULL GROUP BY `list_id`, `group_id`;
--> statement-breakpoint
-- Catch up people who joined those groups after the list was shared.
INSERT IGNORE INTO `list_share` (`id`, `list_id`, `email`, `user_id`, `group_id`)
SELECT LEFT(REPLACE(UUID(), '-', ''), 22), lgs.`list_id`, LOWER(u.`email`), u.`id`, lgs.`group_id`
FROM `list_group_share` lgs
JOIN `friend_group_member` m ON m.`group_id` = lgs.`group_id`
JOIN `user` u ON u.`id` = m.`user_id`
JOIN `list` l ON l.`id` = lgs.`list_id`
WHERE u.`id` <> l.`owner_id`
  AND NOT EXISTS (SELECT 1 FROM `list_share` s WHERE s.`list_id` = lgs.`list_id` AND (s.`user_id` = u.`id` OR s.`email` = LOWER(u.`email`)));
