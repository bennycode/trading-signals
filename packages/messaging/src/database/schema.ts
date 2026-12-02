import {sqliteTable, integer, text, type AnySQLiteColumn} from 'drizzle-orm/sqlite-core';
import {sql} from 'drizzle-orm';

export const accounts = sqliteTable('accounts', {
  apiKey: text('apiKey').notNull(),
  apiSecret: text('apiSecret').notNull(),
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

/**
 * A momentum portfolio the bot keeps aligned with the S&P 500's momentum ranking.
 *
 * One row per account, because the holdings it reconciles against are the account's. `lastWindow`
 * is the formation window it last traded, stored as `YYYY-MM`: the ranking only moves when that
 * rolls over, so comparing against it makes a rebalance idempotent however often the scheduler
 * ticks, and a tick missed while the process was down is picked up by the next one rather than
 * skipping the month.
 */
export const momentumPortfolios = sqliteTable('momentumPortfolios', {
  accountId: integer('accountId')
    .notNull()
    .references(() => accounts.id, {onDelete: 'cascade'}),
  /** Average ranges below the entry for each holding's protective floor. */
  atrMultiple: text('atrMultiple').notNull().default('2'),
  createdAt: text('createdAt').default(sql`(CURRENT_TIMESTAMP)`),
  /** Off by default, so a row can be created and inspected before it trades. */
  enabled: integer('enabled', {mode: 'boolean'}).notNull().default(false),
  id: integer('id').primaryKey({autoIncrement: true}),
  lastRunAt: integer('lastRunAt'),
  /** The formation window last traded, `YYYY-MM`. */
  lastWindow: text('lastWindow'),
  /** Largest number of orders a single rebalance may place before it refuses and reports instead. */
  maxOrders: integer('maxOrders').notNull().default(60),
  topN: integer('topN').notNull().default(20),
  userId: text('userId').notNull(),
});

export type MomentumPortfolioRow = typeof momentumPortfolios.$inferSelect;
export type NewMomentumPortfolioRow = typeof momentumPortfolios.$inferInsert;
