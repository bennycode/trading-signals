import {drizzle} from 'drizzle-orm/node-sqlite';
import {migrate} from 'drizzle-orm/node-sqlite/migrator';
import {mkdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {databaseDirectory} from './databaseDirectory.js';
import {LOCK_WAIT_MS} from './initializeDatabase.js';
import {logger} from '../logger.js';

mkdirSync(databaseDirectory, {recursive: true});
const dbPath = path.join(databaseDirectory, 'typedtrader.db');
const sqlite = new DatabaseSync(dbPath, {timeout: LOCK_WAIT_MS});
sqlite.exec('PRAGMA foreign_keys = ON');

const db = drizzle({client: sqlite});

// Run migrations
migrate(db, {migrationsFolder: path.join(import.meta.dirname, '../../migrations')});

logger.info('Migrations completed successfully');
sqlite.close();
