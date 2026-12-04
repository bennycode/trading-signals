CREATE TABLE `instrument_owners` (
	`accountId` integer NOT NULL,
	`instrument` text NOT NULL,
	`strategyId` text NOT NULL,
	PRIMARY KEY(`accountId`, `instrument`),
	FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `order_journal` (
	`accountId` integer NOT NULL,
	`clientOrderId` text NOT NULL,
	`instrument` text NOT NULL,
	`orderId` text,
	`reserved` text,
	`slot` text NOT NULL,
	`status` text NOT NULL,
	`strategyId` text NOT NULL,
	`writtenAt` integer NOT NULL,
	PRIMARY KEY(`accountId`, `instrument`, `strategyId`, `slot`),
	FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
