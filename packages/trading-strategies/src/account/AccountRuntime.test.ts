import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import {AccountLedger} from './AccountLedger.js';
import {AccountRuntime} from './AccountRuntime.js';
import type {AccountStrategy, Decision, StrategyContext} from './AccountStrategy.js';
import {InMemoryOrderJournal} from './OrderJournal.js';
import {InMemoryOwnershipStore} from './OwnershipStore.js';
import {OrderRouter} from './OrderRouter.js';

const aapl = new TradingPair('AAPL', 'USD');
const msft = new TradingPair('MSFT', 'USD');

function candle(pair: TradingPair, price: string): Candle {
  const openTimeInMillis = Date.UTC(2026, 0, 5, 15);
  return {
    base: pair.base,
    close: price,
    counter: pair.counter,
    high: price,
    low: price,
    open: price,
    openTimeInISO: new Date(openTimeInMillis).toISOString(),
    openTimeInMillis,
    sizeInMillis: 60_000,
    volume: '1000',
  };
}

function createAccount() {
  const broker = new AlpacaBrokerMock({
    balances: new Map([['USD', {available: new Big('10000'), hold: new Big(0)}]]),
    feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
    tradingRules: {
      base_increment: '1',
      base_max_size: '1000000',
      base_min_size: '1',
      counter_increment: '0.01',
      counter_min_size: '1',
    },
  });
  broker.processCandle(candle(aapl, '100'));
  broker.processCandle(candle(msft, '100'));
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger});
  const market = {
    getRecentCandles: broker.getRecentCandles.bind(broker),
    getRecentCandlesForPairs: async () => new Map(),
  };
  return {broker, ledger, runtime: new AccountRuntime({ledger, market, router})};
}

/** A strategy that decides whatever the test tells it to, and remembers what it was shown. */
function strategy(
  id: string,
  decide: (context: StrategyContext) => Decision
): AccountStrategy & {seen: StrategyContext[]} {
  const seen: StrategyContext[] = [];
  return {
    decide: async context => {
      seen.push(context);
      return decide(context);
    },
    everyMs: 10,
    id,
    seen,
  };
}

const buy = (price: string): OrderAdvice => ({
  amount: '1',
  amountIn: 'base',
  price,
  side: OrderSide.BUY,
  type: OrderType.LIMIT,
});

describe('AccountRuntime', () => {
  it('carries out a decision about several instruments, in the order given', async () => {
    const {broker, runtime} = createAccount();
    const portfolio = strategy('momentum', () => [
      {orders: [{advice: buy('90'), slot: 'entry'}], pair: aapl},
      {orders: [{advice: buy('80'), slot: 'entry'}], pair: msft},
    ]);

    const outcome = await runtime.decideOnce(portfolio);

    expect(outcome.map(({outcomes, pair}) => `${pair.base} ${outcomes.map(result => result.status).join()}`)).toEqual([
      'AAPL placed',
      'MSFT placed',
    ]);
    expect(await broker.getOpenOrders(aapl)).toHaveLength(1);
    expect(await broker.getOpenOrders(msft)).toHaveLength(1);
  });

  it('shows a strategy the instruments it owns', async () => {
    const {runtime} = createAccount();
    const portfolio = strategy('momentum', () => [{orders: [{advice: buy('90'), slot: 'entry'}], pair: aapl}]);

    await runtime.decideOnce(portfolio);
    await runtime.decideOnce(portfolio);

    expect(portfolio.seen[1]?.owned.map(pair => pair.asString('/'))).toEqual(['AAPL/USD']);
  });

  it('gives up an instrument once the strategy wants nothing there and holds nothing of it', async () => {
    const {ledger, runtime} = createAccount();
    let wanted = true;
    const portfolio = strategy('momentum', () => [
      {orders: wanted ? [{advice: buy('90'), slot: 'entry'}] : [], pair: aapl},
    ]);
    await runtime.decideOnce(portfolio);

    wanted = false;
    await runtime.decideOnce(portfolio);

    expect(ledger.ownerOf(aapl), 'free for another strategy').toBeUndefined();
  });

  it('reports an instrument another strategy owns, and still carries out the rest of the decision', async () => {
    const {runtime} = createAccount();
    const failures: string[] = [];
    runtime.on('failure', (id, error) => failures.push(`${id}: ${error.name}`));
    await runtime.decideOnce(strategy('momentum', () => [{orders: [{advice: buy('90'), slot: 'entry'}], pair: aapl}]));

    const outcome = await runtime.decideOnce(
      strategy('scalp', () => [
        {orders: [{advice: buy('91'), slot: 'entry'}], pair: aapl},
        {orders: [{advice: buy('80'), slot: 'entry'}], pair: msft},
      ])
    );

    expect(failures).toEqual(['scalp: InstrumentOwnedError']);
    expect(
      outcome.map(({pair}) => pair.base),
      'MSFT does not depend on AAPL'
    ).toEqual(['MSFT']);
  });

  it('refuses a decision that names an instrument twice', async () => {
    const {broker, runtime} = createAccount();
    const failures: string[] = [];
    runtime.on('failure', (_, error) => failures.push(error.message));

    await runtime.decideOnce(
      strategy('momentum', () => [
        {orders: [{advice: buy('90'), slot: 'entry'}], pair: aapl},
        {orders: [{advice: buy('91'), slot: 'other'}], pair: aapl},
      ])
    );

    expect(failures[0]).toMatch(/repeats one/);
    expect(await broker.getOpenOrders(aapl), 'nothing of an ambiguous decision is carried out').toEqual([]);
  });

  it('forgets a removed strategy, leaving what it placed to nobody', async () => {
    const {broker, ledger, runtime} = createAccount();
    await runtime.decideOnce(strategy('momentum', () => [{orders: [{advice: buy('90'), slot: 'entry'}], pair: aapl}]));

    await runtime.remove('momentum');

    expect(ledger.ownerOf(aapl), 'no strategy holds on to an instrument for one that is gone').toBeUndefined();
    expect(await broker.getOpenOrders(aapl), 'its orders stay with the broker').toHaveLength(1);
  });

  it('keeps going when nobody listens for failures', async () => {
    const {runtime} = createAccount();
    const failing = strategy('broken', () => {
      throw new Error('no data');
    });

    await expect(runtime.decideOnce(failing), 'an unheard failure must not stop the clock').resolves.toEqual([]);
  });

  it('does not ask a stopped strategy for a decision that was still queued', async () => {
    const {runtime} = createAccount();
    let release: () => void = () => {};
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    const slow = strategy('momentum', () => []);
    const busy = runtime.decideOnce({
      ...slow,
      decide: async context => {
        await held;
        return slow.decide(context);
      },
    });

    const stop = runtime.add(slow);
    await new Promise(resolve => setTimeout(resolve, 20));
    stop();
    release();
    await busy;
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(slow.seen, 'the queued scheduled decision found the run stopped').toHaveLength(1);
  });

  it("asks again on the strategy's clock, until stopped", async () => {
    const {runtime} = createAccount();
    const portfolio = strategy('momentum', () => []);

    const stop = runtime.add(portfolio);
    await vi.waitFor(() => expect(portfolio.seen.length).toBeGreaterThanOrEqual(2));
    stop();
    const decided = portfolio.seen.length;
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(portfolio.seen.length, 'no decision after it was stopped').toBe(decided);
  });
});
