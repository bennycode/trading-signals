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
const START = Date.UTC(2025, 0, 1);
/** Enough daily history to rank on: a year of formation, a month of skip and the range's warm-up. */
const DAYS = 360;

/**
 * Daily candles of a name that grows at a steady rate, so its rank is known in advance. `range` is
 * how far the day's high and low sit from the close, which is what the average range is measured
 * from: a name pinned near a takeover price trades in a fraction of the usual one.
 */
function history(symbol: string, dailyGrowth: number, endDay = DAYS, range = 0.01): Candle[] {
  return Array.from({length: DAYS}, (_, index) => {
    const day = endDay - DAYS + index;
    const close = 100 * (1 + dailyGrowth) ** day;
    const openTimeInMillis = START + day * ONE_DAY;
    return {
      base: symbol,
      close: close.toFixed(4),
      counter: 'USD',
      high: (close * (1 + range)).toFixed(4),
      low: (close * (1 - range)).toFixed(4),
      open: close.toFixed(4),
      openTimeInISO: new Date(openTimeInMillis).toISOString(),
      openTimeInMillis,
      sizeInMillis: ONE_DAY,
      volume: '1000',
    };
  });
}

function createAccount(
  growth: Record<string, number>,
  cash = '30000',
  held: Record<string, string> = {},
  ranges: Record<string, number> = {}
) {
  const broker = new AlpacaBrokerMock({
    balances: new Map([
      ['USD', {available: new Big(cash), hold: new Big(0)}],
      ...Object.entries(held).map(([symbol, size]) => [symbol, {available: new Big(size), hold: new Big(0)}] as const),
    ]),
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
  const series = new Map(
    Object.entries(growth).map(([symbol, rate]) => [symbol, history(symbol, rate, DAYS, ranges[symbol])])
  );
  const clock = {day: DAYS};
  /** The market from here on: each name's history now ends today, at its new rate. */
  const turn = (rates: Record<string, number>, days: number) => {
    clock.day += days;
    for (const [symbol, rate] of Object.entries(rates)) {
      series.set(symbol, history(symbol, rate, clock.day, ranges[symbol]));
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
  return {at, broker, market, now, runtime, trade, turn, universe};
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

  /*
   * What happens when the ownership table is lost while the broker still holds the portfolio: every
   * holding reads as somebody else's, so it is left out of the ranking and of the equity the sleeve is
   * sized against. Sized against the cash alone, a second sleeve would go on top of the first, and the
   * first would keep no floor.
   */
  it('leaves a holding it does not own out of the sleeve it sizes', async () => {
    const {broker, runtime, universe} = createAccount(growth, '10000', {AAA: '25'});
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});

    await runtime.decideOnce(portfolio);

    expect(
      await broker.getOpenOrders(new TradingPair('AAA', 'USD')),
      'a floor sized to everything held would sell a position that is not the strategy’s'
    ).toEqual([]);
  });

  it('takes a holding listed in `adopt` back as its own, floor and all', async () => {
    const {broker, runtime, trade, universe} = createAccount(growth, '10000', {AAA: '25'});
    const portfolio = new MomentumPortfolio({
      config: {adopt: ['AAA'], dryRun: false, topN: 3},
      id: 'momentum',
      universe,
    });

    await runtime.decideOnce(portfolio);
    trade();
    await runtime.decideOnce(portfolio);

    const resting = await broker.getOpenOrders(new TradingPair('AAA', 'USD'));
    expect(
      resting.map(order => order.type),
      'adopted, it is the strategy’s to protect like any other holding'
    ).toEqual([OrderType.STOP]);
  });

  it('reopens a month already traded when a holding is adopted into it', async () => {
    const {broker, runtime, trade, universe} = createAccount(growth, '10000', {AAA: '25'});
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});
    // The month is traded without AAA, as it would be after the ownership record was lost.
    await runtime.decideOnce(portfolio);
    trade();
    await runtime.decideOnce(portfolio);
    const traded = portfolio.state.tradedWindow;

    const adopting = new MomentumPortfolio({
      config: {adopt: ['AAA'], dryRun: false, topN: 3},
      id: 'momentum',
      state: portfolio.state,
      universe,
    });
    await runtime.decideOnce(adopting);
    trade();
    await runtime.decideOnce(adopting);
    const settled = adopting.state.tradedWindow;
    await runtime.decideOnce(adopting);

    expect(traded, 'the month was done before the holding arrived').not.toBeNull();
    expect(settled, 'the reopened month is traded again, holding and all').not.toBeNull();
    expect(adopting.state.tradedWindow, 'a holding counts once, or every look would rotate the portfolio again').toBe(
      settled
    );
    expect(
      (await broker.getOpenOrders(new TradingPair('AAA', 'USD'))).map(order => order.type),
      'waiting for next month would leave it unprotected until then'
    ).toEqual([OrderType.STOP]);
  });

  it('reopens the month again when an adopted holding has to be taken back a second time', async () => {
    const {at, market, universe} = createAccount(growth, '10000', {AAA: '25'});
    const aaa = new TradingPair('AAA', 'USD');
    const snapshot = (held: boolean) => ({
      balances: [
        {available: '10000', currency: 'USD', hold: '0', position: OrderPosition.LONG},
        ...(held ? [{available: '25', currency: 'AAA', hold: '0', position: OrderPosition.LONG}] : []),
      ],
      openOrders: new Map(),
      unread: new Set<string>(),
    });
    const portfolio = new MomentumPortfolio({
      config: {adopt: ['AAA'], dryRun: false, topN: 3},
      id: 'momentum',
      state: {adopted: ['AAA'], tradedWindow: windowKey(at())},
      universe,
    });

    // The ownership record is lost: it holds AAA but no longer owns it.
    await portfolio.decide({market, now: at(), owned: [], snapshot: snapshot(true)});
    expect(portfolio.state.adopted, 'a name it does not own is not a name it has taken in').toEqual([]);

    await portfolio.decide({market, now: at(), owned: [aaa], snapshot: snapshot(true)});

    expect(
      portfolio.state.tradedWindow,
      'remembered as already adopted, it would sit outside the sleeve until next month'
    ).toBeNull();
  });

  it('reports the preview again once an adopted holding is part of it', async () => {
    const {broker, runtime, universe} = createAccount(growth, '10000', {AAA: '25'});
    const messages: string[] = [];
    const portfolio = new MomentumPortfolio({config: {topN: 3}, id: 'momentum', universe});
    portfolio.onMessage = text => messages.push(text);
    await runtime.decideOnce(portfolio);

    const adopting = new MomentumPortfolio({
      config: {adopt: ['AAA'], topN: 3},
      id: 'momentum',
      state: portfolio.state,
      universe,
    });
    adopting.onMessage = text => messages.push(text);
    await runtime.decideOnce(adopting);

    expect(messages, 'a preview that leaves the adopted holding out is not the plan that would run').toHaveLength(2);
    expect(await broker.getOpenOrders(new TradingPair('AAA', 'USD')), 'a dry run still places nothing').toEqual([]);
  });

  it('never buys a name it owns but is short of', async () => {
    const {market, universe} = createAccount(growth);
    const portfolio = new MomentumPortfolio({
      config: {adopt: ['AAA'], dryRun: false, topN: 3},
      id: 'momentum',
      universe,
    });

    const decision = await portfolio.decide({
      market,
      now: Date.UTC(2025, 0, 1) + 360 * ONE_DAY,
      // Adopted, so it is the strategy's own, and the account is short of it.
      owned: [new TradingPair('AAA', 'USD')],
      snapshot: {
        balances: [
          {available: '30000', currency: 'USD', hold: '0', position: OrderPosition.LONG},
          {available: '5', currency: 'AAA', hold: '0', position: OrderPosition.SHORT},
        ],
        openOrders: new Map(),
        unread: new Set<string>(),
      },
    });

    const buys = decision.filter(({orders}) => orders.some(order => order.advice.side === OrderSide.BUY));
    expect(
      buys.map(({pair}) => pair.base),
      'the portfolio is long only, so a buy there would cover the short'
    ).not.toContain('AAA');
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

  it('leaves out the strongest name when its range has collapsed, and fills the slot from the ranking', async () => {
    const {broker, runtime, universe} = createAccount(growth, '30000', {}, {AAA: 0.0001});
    const portfolio = new MomentumPortfolio({config: {dryRun: false, topN: 3}, id: 'momentum', universe});

    await runtime.decideOnce(portfolio);

    expect(
      await broker.getOpenOrders(new TradingPair('AAA', 'USD')),
      'a floor set from a range that small rests inside the noise it is there to ignore'
    ).toEqual([]);
    const bought = await Promise.all(
      ['BBB', 'CCC', 'DDD'].map(async symbol =>
        (await broker.getOpenOrders(new TradingPair(symbol, 'USD'))).map(order => order.side)
      )
    );
    expect(bought, 'the next names in the ranking take the slot, rather than the month stalling on one skip').toEqual([
      [OrderSide.BUY],
      [OrderSide.BUY],
      [OrderSide.BUY],
    ]);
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
