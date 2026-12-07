import {drizzle, type NodeSQLiteDatabase} from 'drizzle-orm/node-sqlite';
import {migrate} from 'drizzle-orm/node-sqlite/migrator';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {accounts} from './schema.js';
import {logger} from '../logger.js';

export let db: NodeSQLiteDatabase;

/** How long a write waits for another connection's lock, as the CLI and the bot share the file. */
export const LOCK_WAIT_MS = 5_000;

/**
 * Reads every account, so a key that does not match the stored credentials is found here instead of
 * leaving the bot up with strategies silently unable to reach their broker. A database written
 * before the credentials were encrypted column by column was encrypted as a whole file, which this
 * driver cannot open at all, and it fails here too.
 */
function assertReadable(database: NodeSQLiteDatabase, dbPath: string): void {
  try {
    database.select().from(accounts).all();
  } catch (error) {
    throw new Error(
      `${dbPath} cannot be read with this TYPEDTRADER_DB_ENCRYPTION_KEY. Set the key the accounts were stored with, or start from a new database.`,
      {cause: error}
    );
  }
}

export async function initializeDatabase() {
  const dbDirectory = process.env.TYPEDTRADER_DB_DIRECTORY;

  if (!dbDirectory) {
    throw new Error('TYPEDTRADER_DB_DIRECTORY environment variable is required');
  }

  if (!process.env.TYPEDTRADER_DB_ENCRYPTION_KEY) {
    throw new Error('TYPEDTRADER_DB_ENCRYPTION_KEY environment variable is required');
  }

  const dbPath = path.join(dbDirectory, 'typedtrader.db');
  const sqlite = new DatabaseSync(dbPath, {timeout: LOCK_WAIT_MS});
  sqlite.exec('PRAGMA foreign_keys = ON');

  db = drizzle({client: sqlite});

  // Run migrations
  migrate(db, {migrationsFolder: path.join(import.meta.dirname, '../../migrations')});
  assertReadable(db, dbPath);

  logger.info({dbPath}, 'TypedTrader database initialized successfully');
}
