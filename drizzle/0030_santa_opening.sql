ALTER TABLE `santa` ADD `reveal_on_open` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `santa_member` ADD `opened_at` timestamp(3);