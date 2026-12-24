import {
  customType,
  sqliteTable,
  integer,
  primaryKey,
  text,
  unique,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import {sql} from 'drizzle-orm';
import {decryptSecret, encryptSecret} from './secretCipher.js';

/**
 * A credential: text in every query, {@link encryptSecret}'s output in the file. Declaring it here
 * covers every read and write of the column, so no caller can store one by accident in the clear.
 */
const secret = (field: string) =>
  customType<{data: string; driverData: string}>({
    dataType: () => 'text',
    fromDriver: stored => decryptSecret(stored, field),
    toDriver: plain => encryptSecret(plain, field),
  })(field);

export const accounts = sqliteTable('accounts', {
  apiKey: secret('apiKey').notNull(),
  apiSecret: secret('apiSecret').notNull(),
  /** Broker-issued identity established while the credentials are authenticated in isolation. */
  brokerAccountId: text('brokerAccountId'),
  createdAt: text('createdAt').default('CURRENT_TIMESTAMP'),
  exchange: text('exchange').notNull(),
  id: integer('id').primaryKey({autoIncrement: true}),
  isPaper: integer('isPaper', {mode: 'boolean'}).notNull().default(true),
  /**
   * Optional reference to another account whose credentials supply market data for this
   * one. Required for brokers without their own data feed (e.g. Trading212, which reuses
   * an existing Alpaca account). `set null` so deleting the data-source account leaves
   * this account intact (just without a feed) rather than cascade-deleting it.
   */
  marketDataAccountId: integer('marketDataAccountId').references((): AnySQLiteColumn => accounts.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull().unique(),
  updatedAt: text('updatedAt').default('CURRENT_TIMESTAMP'),
  userId: text('userId').notNull(),
});

export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

/** Extra candle feeds of a user, asked for what the feed of an account does not know. */
export const marketDataSources = sqliteTable(
  'market_data_sources',
  {
    apiKey: secret('apiKey').notNull(),
    createdAt: text('createdAt').default(sql`(CURRENT_TIMESTAMP)`),
    id: integer('id').primaryKey({autoIncrement: true}),
    provider: text('provider', {enum: ['EODHD']}).notNull(),
    userId: text('userId').notNull(),
  },
  table => [unique().on(table.userId, table.provider)]
);

export type MarketDataSourceRow = typeof marketDataSources.$inferSelect;
export type NewMarketDataSourceRow = typeof marketDataSources.$inferInsert;

export const watches = sqliteTable('watches', {
  accountId: integer('accountId')
    .notNull()
    .references(() => accounts.id, {onDelete: 'cascade'}),
  alertPrice: text('alertPrice').notNull(),
  baselinePrice: text('baselinePrice').notNull(),
  createdAt: text('createdAt').default(sql`(CURRENT_TIMESTAMP)`),
  id: integer('id').primaryKey({autoIncrement: true}),
  intervalMs: integer('intervalMs').notNull(),
  pair: text('pair').notNull(),
  thresholdDirection: text('thresholdDirection', {enum: ['up', 'down']}).notNull(),
  thresholdType: text('thresholdType', {enum: ['percent', 'absolute']}).notNull(),
  thresholdValue: text('thresholdValue').notNull(),
});

export type Watch = typeof watches.$inferSelect;
export type NewWatch = typeof watches.$inferInsert;

export const strategies = sqliteTable('strategies', {
  accountId: integer('accountId')
    .notNull()
    .references(() => accounts.id, {onDelete: 'cascade'}),
  config: text('config').notNull(),
  createdAt: text('createdAt').default(sql`(CURRENT_TIMESTAMP)`),
  id: integer('id').primaryKey({autoIncrement: true}),
  pair: text('pair').notNull(),
  state: text('state'),
  strategyName: text('strategyName').notNull(),
});

export type StrategyRow = typeof strategies.$inferSelect;
export type NewStrategyRow = typeof strategies.$inferInsert;

export const reports = sqliteTable('reports', {
  accountId: integer('accountId')
    .notNull()
    .references(() => accounts.id, {onDelete: 'cascade'}),
  config: text('config').notNull(),
  createdAt: text('createdAt').default(sql`(CURRENT_TIMESTAMP)`),
  id: integer('id').primaryKey({autoIncrement: true}),
  intervalMs: integer('intervalMs'),
  lastRunAt: integer('lastRunAt'),
  reportName: text('reportName').notNull(),
  userId: text('userId').notNull(),
});

export type ReportRow = typeof reports.$inferSelect;
export type NewReportRow = typeof reports.$inferInsert;

/** Which strategy owns which instrument on an account; see `OwnershipStore` in trading-strategies. */
export const instrumentOwners = sqliteTable(
  'instrument_owners',
  {
    accountId: integer('accountId')
      .notNull()
      .references(() => accounts.id, {onDelete: 'cascade'}),
    instrument: text('instrument').notNull(),
    strategyId: text('strategyId').notNull(),
  },
  table => [primaryKey({columns: [table.accountId, table.instrument]})]
);

/** The order each strategy has in each slot, written before it is sent; see `OrderJournal`. */
export const orderJournal = sqliteTable(
  'order_journal',
  {
    accountId: integer('accountId')
      .notNull()
      .references(() => accounts.id, {onDelete: 'cascade'}),
    clientOrderId: text('clientOrderId').notNull(),
    instrument: text('instrument').notNull(),
    orderId: text('orderId'),
    reserved: text('reserved'),
    slot: text('slot').notNull(),
    status: text('status', {enum: ['cancelling', 'placed', 'placing']}).notNull(),
    strategyId: text('strategyId').notNull(),
    writtenAt: integer('writtenAt').notNull(),
  },
  table => [primaryKey({columns: [table.accountId, table.instrument, table.strategyId, table.slot]})]
);
