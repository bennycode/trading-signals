import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {AlpacaBrokerMock, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import {AccountLedger} from '../account/AccountLedger.js';
import {AccountRuntime} from '../account/AccountRuntime.js';
import {InMemoryOrderJournal} from '../account/OrderJournal.js';
import {InMemoryOwnershipStore} from '../account/OwnershipStore.js';
import {OrderRouter} from '../account/OrderRouter.js';
import {MomentumPortfolio, windowKey} from './MomentumPortfolio.js';

const ONE_DAY = 86_400_000;
const START = Date.UTC(2025, 0, 1);
/** Enough daily history to rank on: a year of formation, a month of skip and the range's warm-up. */
const DAYS = 360;

/** Daily candles of a name that grows at a steady rate, so its rank is known in advance. */
function history(symbol: string, dailyGrowth: number): Candle[] {
  return Array.from({length: DAYS}, (_, day) => {
    const close = 100 * (1 + dailyGrowth) ** day;
    const openTimeInMillis = START + day * ONE_DAY;
    return {
      base: symbol,
      close: close.toFixed(4),
      counter: 'USD',
      high: (close * 1.01).toFixed(4),
      low: (close * 0.99).toFixed(4),
      open: close.toFixed(4),
      openTimeInISO: new Date(openTimeInMillis).toISOString(),
      openTimeInMillis,
      sizeInMillis: ONE_DAY,
      volume: '1000',
    };
  });
}

function createAccount(growth: Record<string, number>, cash = '30000') {
  const broker = new AlpacaBrokerMock({
    balances: new Map([['USD', {available: new Big(cash), hold: new Big(0)}]]),
    feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
    tradingRules: {
      base_increment: '0.0001',
      base_max_size: '1000000',
      base_min_size: '0.0001',
      counter_increment: '0.01',
      counter_min_size: '1',
    },
  });
  const universe = Object.keys(growth);
  const series = new Map(Object.entries(growth).map(([symbol, rate]) => [symbol, history(symbol, rate)]));
  for (const candles of series.values()) {
    const last = candles.at(-1);
    if (last) {
      broker.processCandle(last);
    }
  }
  const market = {
    getRecentCandles: broker.getRecentCandles.bind(broker),
    getRecentCandlesForPairs: async (pairs: readonly TradingPair[], count: number) =>
      new Map(
        pairs.flatMap(pair => {
          const candles = series.get(pair.base);
          return candles ? [[pair.asString('/'), candles.slice(-count)] as const] : [];
        })
      ),
  };
  const now = START + DAYS * ONE_DAY;
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger, now: () => now});
  const runtime = new AccountRuntime({ledger, market, now: () => now, router});
  /** Fills whatever is working, at each name's latest close. */
  const trade = () => {
    for (const candles of series.values()) {
      const last = candles.at(-1);
      if (last) {
        broker.processCandle({...last, openTimeInMillis: last.openTimeInMillis + ONE_DAY});
      }
    }
  };
  return {broker, now, runtime, trade, universe};
}

const growth = {AAA: 0.004, BBB: 0.003, CCC: 0.002, DDD: 0.001, EEE: 0, FFF: -0.001};

describe('MomentumPortfolio', () => {
  it('reports the first rebalance in a dry run, once, and places nothing', async () => {
    const {broker, runtime, universe} = createAccount(growth);
    const messages: string[] = [];
    const portfolio = new MomentumPortfolio({config: {topN: 3}, id: 'momentum', universe});
    portfolio.onMessage = text => messages.push(text);

    await runtime.decideOnce(portfolio);
    await runtime.decideOnce(portfolio);

    expect(messages, 'reported once a month, not every hour').toHaveLength(1);
    expect(messages[0]).toMatch(/BUY {2}AAA for 10000\.00[\s\S]*BUY {2}BBB[\s\S]*BUY {2}CCC/);
    expect(await broker.getOpenOrders(new TradingPair('AAA', 'USD'))).toEqual([]);
  });

  it('buys the strongest names in equal parts, then rests each above a floor', async () => {
    const {broker, now, runtime, trade, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});

    const rebalance = await runtime.decideOnce(portfolio);
    trade();
    await runtime.decideOnce(portfolio);

    expect(rebalance.map(({pair, outcomes}) => `${pair.base} ${outcomes.map(o => o.status).join()}`)).toEqual([
      'AAA placed',
      'BBB placed',
      'CCC placed',
    ]);
    expect(portfolio.state.tradedWindow, 'the month is done once every order is out').toBe(windowKey(now));
    for (const symbol of ['AAA', 'BBB', 'CCC']) {
      const resting = await broker.getOpenOrders(new TradingPair(symbol, 'USD'));
      expect(
        resting.map(order => order.type),
        `${symbol} rests above its floor`
      ).toEqual([OrderType.STOP]);
    }
    const usd = (await broker.listBalances()).find(balance => balance.currency === 'USD');
    expect(new Big(usd?.available ?? 0).lt(1), 'the whole account is invested').toBe(true);
  });

  it('keeps each floor in place rather than replacing it on every look', async () => {
    const {broker, runtime, trade, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});
    await runtime.decideOnce(portfolio);
    trade();
    await runtime.decideOnce(portfolio);
    const [floor] = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));

    const again = await runtime.decideOnce(portfolio);

    expect(again.flatMap(({outcomes}) => outcomes.map(outcome => outcome.status))).toEqual(['kept', 'kept', 'kept']);
    expect((await broker.getOpenOrders(new TradingPair('AAA', 'USD')))[0]?.id).toBe(floor?.id);
  });

  it('refuses a month whose ranking is too short to fill the portfolio', async () => {
    const {runtime, universe} = createAccount({AAA: 0.004, BBB: 0.003});
    const messages: string[] = [];
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});
    portfolio.onMessage = text => messages.push(text);

    const outcome = await runtime.decideOnce(portfolio);

    expect(outcome).toEqual([]);
    expect(messages[0], 'concentrating the account into two names is not what the sizing is for').toMatch(
      /Only 2 of 3 names ranked/
    );
  });
});
