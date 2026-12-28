/** Where the bot keeps its database and, unless `TYPEDTRADER_LOG_DIRECTORY` is set, its logs. */
export const databaseDirectory = process.env.TYPEDTRADER_DB_DIRECTORY || '.database';
