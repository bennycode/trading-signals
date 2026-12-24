CREATE TABLE `market_data_sources` (
	`apiKey` text NOT NULL,
	`createdAt` text DEFAULT (CURRENT_TIMESTAMP),
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`provider` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `market_data_sources_userId_provider_unique` UNIQUE(`userId`,`provider`)
);
