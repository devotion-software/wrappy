ALTER TABLE `santa` ADD `require_address` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `santa_member` ADD `address` text;