CREATE TABLE `momentumPortfolios` (
	`accountId` integer NOT NULL,
	`atrMultiple` text DEFAULT '2' NOT NULL,
	`createdAt` text DEFAULT (CURRENT_TIMESTAMP),
	`enabled` integer DEFAULT false NOT NULL,
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lastRunAt` integer,
	`lastWindow` text,
	`maxOrders` integer DEFAULT 60 NOT NULL,
	`topN` integer DEFAULT 20 NOT NULL,
	`userId` text NOT NULL,
	FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
