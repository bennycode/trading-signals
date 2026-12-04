import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {AlpacaBrokerMock, OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import {AccountLedger} from '../account/AccountLedger.js';
import {AccountRuntime} from '../account/AccountRuntime.js';
import {InMemoryOrderJournal} from '../account/OrderJournal.js';
import {InMemoryOwnershipStore} from '../account/OwnershipStore.js';
import {OrderRouter} from '../account/OrderRouter.js';
import {MomentumPortfolio, windowKey} from './MomentumPortfolio.js';

const ONE_DAY = 86_400_000;
const ONE_HOUR = 3_600_000;
const START = Date.UTC(2025, 0, 1);
/** Enough daily history to rank on: a year of formation, a month of skip and the range's warm-up. */
const DAYS = 360;

/** Daily candles of a name that grows at a steady rate, so its rank is known in advance. */
function history(symbol: string, dailyGrowth: number, endDay = DAYS): Candle[] {
  return Array.from({length: DAYS}, (_, index) => {
    const day = endDay - DAYS + index;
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
  const clock = {day: DAYS};
  /** The market from here on: each name's history now ends today, at its new rate. */
  const turn = (rates: Record<string, number>, days: number) => {
    clock.day += days;
    for (const [symbol, rate] of Object.entries(rates)) {
      series.set(symbol, history(symbol, rate, clock.day));
    }
    for (const candles of series.values()) {
      const last = candles.at(-1);
      if (last) {
        broker.processCandle(last);
      }
    }
  };
  turn(growth, 0);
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
  const at = () => START + clock.day * ONE_DAY;
  const now = at();
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger, now: at});
  const runtime = new AccountRuntime({ledger, market, now: at, router});
  /** Fills whatever is working, at each name's latest close. */
  const trade = () => {
    for (const candles of series.values()) {
      const last = candles.at(-1);
      if (last) {
        broker.processCandle({...last, openTimeInMillis: last.openTimeInMillis + ONE_DAY});
      }
    }
  };
  return {at, broker, ledger, market, now, router, runtime, trade, turn, universe};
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

  it('enters new names with limits just above a fresh price when asked to trade outside regular hours', async () => {
    const {at, broker, ledger, market, router, trade, universe} = createAccount(growth);
    // The latest minute is the last candle, so a clock standing at its start reads it as fresh.
    const runtime = new AccountRuntime({ledger, market, now: () => at() - ONE_DAY, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });

    await runtime.decideOnce(portfolio);
    const [order] = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));
    const latest = new Big(history('AAA', growth.AAA).at(-1)?.close ?? 0);
    await runtime.decideOnce(portfolio);
    const resting = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));

    expect(order, 'a limit one percent above the latest price').toMatchObject({
      price: latest.times(1.01).round(2, Big.roundDown).toFixed(),
      type: OrderType.LIMIT,
    });
    expect(
      resting.map(({id}) => id),
      'a limit still working is left alone'
    ).toEqual([order?.id]);
    trade();
    await runtime.decideOnce(portfolio);
    const held = (await broker.listBalances()).filter(balance => ['AAA', 'BBB', 'CCC'].includes(balance.currency));
    expect(held, 'every limit filled').toHaveLength(3);
    expect(portfolio.state.entries, 'filled entries are let go, so a later stop-out is not bought back').toEqual({});
  });

  it('enters new names at market inside the regular session, where a limit could be left behind', async () => {
    const {at, broker, ledger, market, router, universe} = createAccount(growth);
    // Friday 10:00 in New York, the day the latest candle opened.
    const now = at() - ONE_DAY + 15 * ONE_HOUR;
    const fresh = {
      ...market,
      // Each latest minute stamped right now, so only the session can keep a limit off the buy.
      getRecentCandlesForPairs: async (pairs: readonly TradingPair[], count: number) =>
        new Map(
          [...(await market.getRecentCandlesForPairs(pairs, count))].map(([key, candles]) => [
            key,
            candles.map(candle => ({...candle, openTimeInMillis: now})),
          ])
        ),
    };
    const runtime = new AccountRuntime({ledger, market: fresh, now: () => now, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });

    await runtime.decideOnce(portfolio);
    const [order] = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));

    expect(order?.type).toBe(OrderType.MARKET);
    expect(portfolio.state.entries, 'a market buy is not waited for').toEqual({});
  });

  it('routes the swaps of resting limits before an expired entry, so their cash is free when it buys', async () => {
    const {at, broker, ledger, market, router, universe} = createAccount(growth);
    const clock = {now: at() - ONE_DAY};
    const runtime = new AccountRuntime({ledger, market, now: () => clock.now, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });
    const aaa = new TradingPair('AAA', 'USD');
    await runtime.decideOnce(portfolio);
    const [expired] = await broker.getOpenOrders(aaa);
    await broker.cancelOrderById(aaa, expired?.id ?? '');

    clock.now += 15 * ONE_HOUR;
    const outcome = await runtime.decideOnce(portfolio);

    expect(outcome.map(({pair}) => pair.base)).toEqual(['BBB', 'CCC', 'AAA']);
  });

  it('swaps an entry limit still resting at the open for a market buy of the same cash', async () => {
    const {at, broker, ledger, market, router, universe} = createAccount(growth);
    const clock = {now: at() - ONE_DAY};
    const runtime = new AccountRuntime({ledger, market, now: () => clock.now, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });
    const aaa = new TradingPair('AAA', 'USD');
    await runtime.decideOnce(portfolio);
    const planned = portfolio.state.entries.AAA;

    clock.now += 15 * ONE_HOUR;
    await runtime.decideOnce(portfolio);
    const working = await broker.getOpenOrders(aaa);

    expect(
      working.map(order => order.type),
      'the limit is gone, a market buy in its place'
    ).toEqual([OrderType.MARKET]);
    expect(new Big(working[0]?.size ?? 0).eq(planned ?? -1), 'spending what the limit held back').toBe(true);
    await runtime.decideOnce(portfolio);
    expect(
      (await broker.getOpenOrders(aaa)).map(order => order.id),
      'the market buy still working is left alone'
    ).toEqual([working[0]?.id]);
    const unread = await portfolio.decide({
      market,
      now: clock.now,
      owned: [],
      snapshot: {
        balances: [{available: '30000', currency: 'USD', hold: '0', position: OrderPosition.LONG}],
        openOrders: new Map(),
        unread: new Set(['AAA/USD']),
      },
    });
    expect(
      unread.map(({pair}) => pair.base),
      'an entry whose orders could not be read may still have its limit working'
    ).not.toContain('AAA');
    const [swapped] = await broker.getOpenOrders(new TradingPair('BBB', 'USD'));
    const limit = swapped && {...swapped, price: '1', type: OrderType.LIMIT};
    const crowded = await portfolio.decide({
      market,
      now: clock.now,
      owned: [],
      snapshot: {
        balances: [{available: '30000', currency: 'USD', hold: '0', position: OrderPosition.LONG}],
        openOrders: new Map(limit ? [['BBB/USD', [limit, {...limit, id: 'placed-by-hand'}]]] : []),
        unread: new Set<string>(),
      },
    });
    expect(
      crowded.map(({pair}) => pair.base),
      'a second limit beside the entry is not the router to replace, and could fill alongside'
    ).not.toContain('BBB');
  });

  it('places an entry again whose limit expired unfilled, and nothing else', async () => {
    const {at, broker, ledger, market, router, trade, universe} = createAccount(growth);
    const runtime = new AccountRuntime({ledger, market, now: () => at() - ONE_DAY, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });
    const aaa = new TradingPair('AAA', 'USD');
    await runtime.decideOnce(portfolio);
    const [entry] = await broker.getOpenOrders(aaa);
    // The session ends with the price above AAA's limit, so the day order expires.
    await broker.cancelOrderById(aaa, entry?.id ?? '');
    trade();

    const again = await runtime.decideOnce(portfolio);

    expect(
      again.map(({pair, outcomes}) => `${pair.base} ${outcomes.map(outcome => `${outcome.slot} ${outcome.status}`)}`),
      'AAA is bought once more, and the others only keep their floors'
    ).toEqual(['BBB floor placed', 'CCC floor placed', 'AAA rebalance placed']);
    expect(portfolio.state.tradedWindow, 'the month is not planned again').toBe(windowKey(at() - ONE_DAY));
    expect((await broker.getOpenOrders(aaa)).map(order => order.type)).toEqual([OrderType.LIMIT]);
    expect(Object.keys(portfolio.state.entries), 'BBB and CCC filled, so only AAA is still waited for').toEqual([
      'AAA',
    ]);
  });

  it('tops up a holding with a market order, so its floor is not pulled for a limit that may rest', async () => {
    const {at, ledger, market, router, trade, turn, universe} = createAccount(growth);
    const runtime = new AccountRuntime({ledger, market, now: () => at() - ONE_DAY, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });
    await runtime.decideOnce(portfolio);
    trade();
    // AAA falls behind BBB and CCC but stays in the top three, so it is bought back up to its weight.
    turn({AAA: 0.002, BBB: 0.004, CCC: 0.003, DDD: 0.001, EEE: 0, FFF: -0.001}, 31);

    const placed = [];
    for (let look = 0; look < 5 && portfolio.state.tradedWindow !== windowKey(at() - ONE_DAY); look++) {
      placed.push(...(await runtime.decideOnce(portfolio)));
      trade();
    }
    const topUp = placed
      .filter(({pair}) => pair.base === 'AAA')
      .flatMap(({outcomes}) => outcomes)
      .find(outcome => outcome.slot === 'rebalance' && outcome.status === 'placed');

    expect(topUp?.status === 'placed' && topUp.order).toMatchObject({side: OrderSide.BUY, type: OrderType.MARKET});
  });

  it('enters with market orders unless asked to trade outside regular hours', async () => {
    const {at, broker, ledger, market, router, universe} = createAccount(growth);
    const runtime = new AccountRuntime({ledger, market, now: () => at() - ONE_DAY, router});
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});

    await runtime.decideOnce(portfolio);
    const [order] = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));

    expect(order?.type).toBe(OrderType.MARKET);
  });

  it('enters at market when its limit would buy whole shares, which Alpaca keeps outside extended hours', async () => {
    const limit = new Big(history('AAA', growth.AAA).at(-1)?.close ?? 0).times(1.01);
    // Ten shares of AAA at its limit for each of the three names.
    const {at, broker, ledger, market, router, universe} = createAccount(growth, limit.times(30).toFixed());
    const runtime = new AccountRuntime({ledger, market, now: () => at() - ONE_DAY, router});
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });

    await runtime.decideOnce(portfolio);
    const types = await Promise.all(
      ['AAA', 'BBB'].map(async symbol => (await broker.getOpenOrders(new TradingPair(symbol, 'USD')))[0]?.type)
    );

    expect(types).toEqual([OrderType.MARKET, OrderType.LIMIT]);
  });

  it('enters with a market order when the latest price is too old to set a limit from', async () => {
    const {broker, runtime, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({
      config: {dryRun: false, extendedHours: true, topN: 3},
      id: 'momentum',
      universe,
    });

    await runtime.decideOnce(portfolio);
    const [order] = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));

    expect(order?.type, 'a day-old minute is no price to set a limit from').toBe(OrderType.MARKET);
    expect(portfolio.state.entries, 'a market buy does not expire, so it is not waited for').toEqual({});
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

  it('places nothing in a dry run, floors included, even after a live run traded the month', async () => {
    const {broker, now, runtime, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({
      config: {topN: 3},
      id: 'momentum',
      state: {floors: {AAA: '1'}, tradedWindow: windowKey(now)},
      universe,
    });

    const outcome = await runtime.decideOnce(portfolio);

    expect(outcome).toEqual([]);
    expect(await broker.getOpenOrders(new TradingPair('AAA', 'USD'))).toEqual([]);
  });

  it('leaves a ranked name alone that someone else holds', async () => {
    const {broker, runtime, universe} = createAccount(growth);
    await broker.placeMarketOrder(new TradingPair('AAA', 'USD'), {
      side: OrderSide.BUY,
      size: '1000',
      sizeInCounter: true,
    });
    broker.processCandle({...(await broker.getLatestCandle(new TradingPair('AAA', 'USD'), ONE_DAY)), base: 'AAA'});
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});

    const outcome = await runtime.decideOnce(portfolio);

    const bought = outcome.map(({pair}) => pair.base);
    expect(bought, 'its floor would sell their shares too').not.toContain('AAA');
    expect(bought, 'the next in line takes its place').toEqual(['BBB', 'CCC', 'DDD']);
    expect(
      portfolio.state.tradedWindow,
      'so the month can finish and nothing stopped out is bought back'
    ).not.toBeNull();
  });

  it('sells first, and buys with the proceeds only once the sells have filled', async () => {
    const {at, broker, runtime, trade, turn, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});
    await runtime.decideOnce(portfolio);
    trade();
    // A month later FFF leads, pushing CCC out; AAA and BBB stay close enough to their weight to be left alone.
    turn({AAA: 0.004, BBB: 0.003, CCC: 0.002, DDD: 0.001, EEE: 0, FFF: 0.006}, 31);

    const first = await runtime.decideOnce(portfolio);
    const meanwhile = await Promise.all(
      ['AAA', 'BBB'].map(async symbol => (await broker.getOpenOrders(new TradingPair(symbol, 'USD'))).map(o => o.type))
    );
    for (let look = 0; look < 5 && portfolio.state.tradedWindow !== windowKey(at()); look++) {
      trade();
      await runtime.decideOnce(portfolio);
    }

    expect(
      first.flatMap(({outcomes}) => outcomes).every(outcome => outcome.status !== 'waiting'),
      'only sells go out first, so none of them waits for cash'
    ).toBe(true);
    expect(
      first.map(({pair}) => pair.base),
      'nothing is bought before the sells have filled'
    ).not.toContain('FFF');
    expect(meanwhile, 'holdings the rotation leaves alone keep a floor while it is under way').toEqual([
      [OrderType.STOP],
      [OrderType.STOP],
    ]);
    expect(portfolio.state.tradedWindow, 'the rotation completes').toBe(windowKey(at()));
    trade();
    // What is left after selling everything rounds down below the size increment, which is not a holding.
    const held = (await broker.listBalances()).filter(balance =>
      new Big(balance.available).plus(balance.hold).gt('0.01')
    );
    expect(held.map(balance => balance.currency).sort()).toEqual(['AAA', 'BBB', 'FFF']);
  });

  it('leaves a ranked name alone that someone else is short of', async () => {
    const {at, market, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});

    const decision = await portfolio.decide({
      market,
      now: at(),
      owned: [],
      snapshot: {
        balances: [
          {available: '30000', currency: 'USD', hold: '0', position: OrderPosition.LONG},
          {available: '5', currency: 'AAA', hold: '0', position: OrderPosition.SHORT},
        ],
        openOrders: new Map(),
        unread: new Set<string>(),
      },
    });

    const bought = decision.map(({pair}) => pair.base);
    expect(bought, 'the rest of the ranking is bought').toContain('BBB');
    expect(bought, 'buying it would cover their short').not.toContain('AAA');
  });

  it('sells at once a holding that gapped through its floor before the stop could rest', async () => {
    const {broker, runtime, trade, turn, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});
    await runtime.decideOnce(portfolio);
    // AAA falls hard within the same month, below the floor set from the price it was bought at.
    turn({AAA: -0.01}, 1);
    trade();

    await runtime.decideOnce(portfolio);
    trade();

    const aaa = (await broker.listBalances()).find(balance => balance.currency === 'AAA');
    expect(new Big(aaa?.available ?? 0).plus(aaa?.hold ?? 0).lt('0.01'), 'the floor is what it is for').toBe(true);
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
