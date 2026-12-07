import {drizzle} from 'drizzle-orm/node-sqlite';
import {migrate} from 'drizzle-orm/node-sqlite/migrator';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {LOCK_WAIT_MS} from './initializeDatabase.js';
import {logger} from '../logger.js';

const dbDirectory = process.env.TYPEDTRADER_DB_DIRECTORY;

if (!dbDirectory) {
  throw new Error('TYPEDTRADER_DB_DIRECTORY environment variable is required');
}

const dbPath = path.join(dbDirectory, 'typedtrader.db');
const sqlite = new DatabaseSync(dbPath, {timeout: LOCK_WAIT_MS});
sqlite.exec('PRAGMA foreign_keys = ON');

const db = drizzle({client: sqlite});

// Run migrations
migrate(db, {migrationsFolder: path.join(import.meta.dirname, '../../migrations')});

logger.info('Migrations completed successfully');
sqlite.close();
