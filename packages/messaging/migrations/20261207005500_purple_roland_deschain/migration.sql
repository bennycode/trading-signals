CREATE TABLE `accounts` (
	`apiKey` text NOT NULL,
	`apiSecret` text NOT NULL,
	`createdAt` text DEFAULT 'CURRENT_TIMESTAMP',
	`exchange` text NOT NULL,
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`isPaper` integer DEFAULT true NOT NULL,
	`marketDataAccountId` integer,
	`name` text NOT NULL UNIQUE,
	`updatedAt` text DEFAULT 'CURRENT_TIMESTAMP',
	`userId` text NOT NULL,
	CONSTRAINT `fk_accounts_marketDataAccountId_accounts_id_fk` FOREIGN KEY (`marketDataAccountId`) REFERENCES `accounts`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `instrument_owners` (
	`accountId` integer NOT NULL,
	`instrument` text NOT NULL,
	`strategyId` text NOT NULL,
	CONSTRAINT `instrument_owners_pk` PRIMARY KEY(`accountId`, `instrument`),
	CONSTRAINT `fk_instrument_owners_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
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
	CONSTRAINT `order_journal_pk` PRIMARY KEY(`accountId`, `instrument`, `strategyId`, `slot`),
	CONSTRAINT `fk_order_journal_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`accountId` integer NOT NULL,
	`config` text NOT NULL,
	`createdAt` text DEFAULT (CURRENT_TIMESTAMP),
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`intervalMs` integer,
	`lastRunAt` integer,
	`reportName` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `fk_reports_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `strategies` (
	`accountId` integer NOT NULL,
	`config` text NOT NULL,
	`createdAt` text DEFAULT (CURRENT_TIMESTAMP),
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`pair` text NOT NULL,
	`state` text,
	`strategyName` text NOT NULL,
	CONSTRAINT `fk_strategies_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `watches` (
	`accountId` integer NOT NULL,
	`alertPrice` text NOT NULL,
	`baselinePrice` text NOT NULL,
	`createdAt` text DEFAULT (CURRENT_TIMESTAMP),
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`intervalMs` integer NOT NULL,
	`pair` text NOT NULL,
	`thresholdDirection` text NOT NULL,
	`thresholdType` text NOT NULL,
	`thresholdValue` text NOT NULL,
	CONSTRAINT `fk_watches_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
);
