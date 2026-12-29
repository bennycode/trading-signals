import {AccountLedger} from '../account/AccountLedger.js';
import {AccountRuntime} from '../account/AccountRuntime.js';
import {InMemoryOrderJournal} from '../account/OrderJournal.js';
import {OrderRouter} from '../account/OrderRouter.js';
import {InMemoryOwnershipStore} from '../account/OwnershipStore.js';
import type {BacktestConfig} from './BacktestConfig.js';
import {backtestMarket} from './backtestMarket.js';

/** The same account setup a live strategy runs on, with nothing kept beyond the run. */
export function simulateAccount(broker: BacktestConfig['broker'], now: () => number) {
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger, now});
  const runtime = new AccountRuntime({candles: broker, ledger, market: backtestMarket(broker), now, router});

  return {ledger, runtime};
}
