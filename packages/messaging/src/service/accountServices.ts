import type {Broker} from '@typedtrader/exchange';
import {AccountLedger, AccountRuntime, OrderRouter} from 'trading-strategies';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {db} from '../database/initializeDatabase.js';
import type {AccountAttributes} from '../database/models/Account.js';
import {SqliteOrderJournal} from '../database/models/AccountLedgerStores.js';
import {SqliteOwnershipStore} from '../database/models/SqliteOwnershipStore.js';
import {Strategy} from '../database/models/Strategy.js';

/** Everything the strategies on one account share: one reader and one writer of the broker. */
export interface AccountServices {
  broker: Pick<Broker, 'toSymbolPair'>;
  ledger: AccountLedger;
  runtime: AccountRuntime;
}

export function createAccountServices(account: AccountAttributes): AccountServices {
  const broker = getAccountBrokerClient(account);
  const ledger = new AccountLedger({broker, store: new SqliteOwnershipStore(db, account.id)});
  const router = new OrderRouter({broker, journal: new SqliteOrderJournal(db, account.id), ledger});
  const runtime = new AccountRuntime({candles: broker, ledger, market: broker, router});
  return {broker, ledger, runtime};
}

/** An inactive strategy may still have orders to cancel. Check the journal without opening a broker connection. */
export async function strategiesWithOrders(accountId: number) {
  const entries = await new SqliteOrderJournal(db, accountId).all();
  const journaled = new Set(entries.map(entry => entry.strategyId));
  return Strategy.findByAccountIds([accountId])
    .filter(row => journaled.has(String(row.id)))
    .map(row => row.id);
}
