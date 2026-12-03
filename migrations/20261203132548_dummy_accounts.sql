ALTER TABLE `users` ADD `is_dummy` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Every account so far is from the dummy backend.
UPDATE `users` SET `is_dummy` = 1;
