import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle, Fill, PendingOrder} from '@typedtrader/exchange';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import {AccountLedger} from './AccountLedger.js';
import {AccountRuntime} from './AccountRuntime.js';
import type {CandleContext, CandleStrategy, Decision} from './AccountRuntime.js';
import {OrdersAwaitingFill} from './candleRun.js';
import {InMemoryOrderJournal} from './OrderJournal.js';
import {InMemoryOwnershipStore} from './OwnershipStore.js';
import {OrderRouter} from './OrderRouter.js';

const aapl = new TradingPair('AAPL', 'USD');
const START = Date.UTC(2026, 0, 5, 15);

function candle(minute: number, price: string): Candle {
  const openTimeInMillis = START + minute * 60_000;
  return {
    base: aapl.base,
    close: price,
    counter: aapl.counter,
    high: price,
    low: price,
    open: price,
    openTimeInISO: new Date(openTimeInMillis).toISOString(),
    openTimeInMillis,
    sizeInMillis: 60_000,
    volume: '1000',
  };
}

/** The mock broker with a candle stream a test drives. */
class StreamingBroker extends AlpacaBrokerMock {
  static readonly TOPIC = 'candles';

  async watchCandles(): Promise<string> {
    return StreamingBroker.TOPIC;
  }

  unwatchCandles(topicId: string): void {
    this.removeAllListeners(topicId);
  }
}

function createAccount() {
  const broker = new StreamingBroker({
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
  broker.setStartTime(new Date(START).toISOString());
  broker.processCandle(candle(0, '100'));
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger});
  const market = {
    getRecentCandles: broker.getRecentCandles.bind(broker),
    getRecentCandlesForPairs: async () => new Map(),
  };
  const clock = {now: START};
  const runtime = new AccountRuntime({candles: broker, ledger, market, now: () => clock.now, router});
  /** One minute passes: the broker trades on it, then the runtime decides on it. */
  const minute = async (index: number, price: string) => {
    clock.now = START + index * 60_000;
    const next = candle(index, price);
    broker.processCandle(next);
    broker.emit(StreamingBroker.TOPIC, next);
    // The candle is queued in the strategy's turn as it is emitted, so settling means it was decided on.
    await runtime.settled('candles');
  };
  const decided: CandleContext[] = [];
  const failures: string[] = [];
  runtime.on('failure', (_id, error) => failures.push(error.message));
  return {broker, decided, failures, ledger, minute, router, runtime};
}

/** A candle strategy that decides what the test says for each minute, and hears its fills. */
function strategy(decided: CandleContext[], decide: (context: CandleContext) => Decision) {
  const fills: Fill[] = [];
  const run: CandleStrategy & {fills: Fill[]} = {
    decide: async context => {
      decided.push(context);
      return decide(context);
    },
    fills,
    onFill: async (fill: Fill, _state: TradingSessionState) => {
      fills.push(fill);
    },
  };
  return run;
}

const buy = {
  advice: {amount: '100', amountIn: 'counter', side: OrderSide.BUY, type: OrderType.MARKET},
  slot: 'order',
} as const;

describe('AccountRuntime on candles', {concurrent: false}, () => {
  it('hears the fills of its own orders only, not of an order placed by hand on its pair', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [buy], pair}] : []));
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});

    await minute(1, '100');
    await minute(2, '100');
    await broker.placeLimitOrder(aapl, {price: '200', side: OrderSide.BUY, size: '1'});
    await minute(3, '100');

    expect(
      buyer.fills.map(fill => fill.side),
      'its market buy, and not the limit bought by hand'
    ).toEqual([OrderSide.BUY]);
  });

  it('takes its orders off the book when stopped with cancelOpenOrders', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '50', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const stop = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limit], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');

    await stop({cancelOpenOrders: true});

    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('refuses a pair another strategy owns, so the two never trade the same instrument', async () => {
    const {decided, ledger, runtime} = createAccount();
    await ledger.claim(aapl, 'momentum');

    await expect(
      runtime.addOnCandles(
        strategy(decided, () => []),
        {id: 'candles', pair: aapl}
      )
    ).rejects.toThrow(/owned by strategy "momentum"/);
  });

  it('needs a candle source to run on', async () => {
    const broker = new StreamingBroker({balances: new Map()});
    const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
    const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger});
    const market = {getRecentCandles: async () => [], getRecentCandlesForPairs: async () => new Map()};
    const runtime = new AccountRuntime({ledger, market, router});

    await expect(
      runtime.addOnCandles(
        strategy([], () => []),
        {id: 'candles', pair: aapl}
      )
    ).rejects.toThrow(/no candle source/);
  });
});

describe('AccountRuntime on candles, when things go wrong', {concurrent: false}, () => {
  it('throws on stop while a cancel is unconfirmed, and cancels again when asked once more', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '50', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const stop = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limit], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');
    const cancel = vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);

    await expect(stop({cancelOpenOrders: true}), 'the broker kept the order').rejects.toThrow(/still being cancelled/);
    cancel.mockRestore();
    // Asked again, it sends the cancel once more; the call after that finds the order gone.
    await expect(stop({cancelOpenOrders: true})).rejects.toThrow(/still being cancelled/);
    await stop({cancelOpenOrders: true});

    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('does not take an order resting by hand for its own when it starts', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    await broker.placeLimitOrder(aapl, {price: '200', side: OrderSide.BUY, size: '1'});
    const watcher = strategy(decided, () => []);
    await runtime.addOnCandles(watcher, {id: 'candles', pair: aapl});

    await minute(1, '100');

    expect(watcher.fills, 'the limit bought by hand filled, and is not its trade').toEqual([]);
  });

  it('hears a fill that lands while it warms up, once it is warm', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const first = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limit], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');
    await first();
    const warming = Promise.withResolvers<void>();
    const again = strategy(decided, () => []);
    const warmedUp = {done: false};
    const init = vi.fn(async () => {
      await warming.promise;
      warmedUp.done = true;
    });
    again.init = init;
    const heard = again.onFill;
    again.onFill = async (fill, state) => {
      expect(warmedUp.done, 'a fill reaches it only once it is warm').toBe(true);
      await heard?.(fill, state);
    };

    const started = runtime.addOnCandles(again, {id: 'candles', pair: aapl});
    await vi.waitFor(() => expect(init, 'warming up').toHaveBeenCalled());
    broker.processCandle(candle(2, '80'));
    await new Promise(resolve => setTimeout(resolve, 10));
    warming.resolve();
    await started;
    await runtime.settled('candles');

    expect(
      again.fills.map(fill => fill.price),
      'its limit at 90, which filled while it was warming up'
    ).toHaveLength(1);
  });

  it('hears the fill of an order whose placement never got an answer', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limit], pair}] : []));
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    const place = broker.placeLimitOrder.bind(broker);
    vi.spyOn(broker, 'placeLimitOrder').mockImplementationOnce(async (...args) => {
      await place(...args);
      // A status of 0 is how a request that went out and never came back reads.
      throw Object.assign(new Error('timeout of 30000ms exceeded'), {status: 0});
    });

    await minute(1, '100');
    await minute(2, '80');

    expect(
      buyer.fills.map(fill => fill.price),
      'its limit at 90, placed though the broker never said so'
    ).toHaveLength(1);
  });

  it('counts its sell that left the book as working until its fill had time to be reported', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    await broker.placeMarketOrder(aapl, {side: OrderSide.BUY, size: '100', sizeInCounter: true});
    await minute(1, '100');
    const sell = {
      advice: {amount: '1', amountIn: 'base', price: '150', side: OrderSide.SELL, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    await runtime.addOnCandles(
      strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [sell], pair}] : [])),
      {id: 'candles', pair: aapl}
    );
    await minute(2, '100');
    const [resting] = await broker.getOpenOrders(aapl);
    // Gone from the book the way a fill reported a minute late looks.
    await broker.cancelOrderById(aapl, resting?.id ?? '');

    await minute(3, '100');
    await minute(5, '100');

    expect(
      decided.map(({state}) => state.hasOutstandingSell),
      'placed, gone a minute ago, gone three minutes ago'
    ).toEqual([false, true, false]);
  });

  it('gives back a pair it claimed when it cannot start, and keeps one it owned before', async () => {
    const {decided, ledger, runtime} = createAccount();
    const broken = strategy(decided, () => []);
    broken.init = async () => {
      throw new Error('no history');
    };

    await expect(runtime.addOnCandles(broken, {id: 'candles', pair: aapl})).rejects.toThrow('no history');
    const afterFresh = ledger.ownerOf(aapl);
    await ledger.claim(aapl, 'candles');
    await expect(runtime.addOnCandles(broken, {id: 'candles', pair: aapl})).rejects.toThrow('no history');

    expect(afterFresh, 'a pair it only just took').toBeUndefined();
    expect(ledger.ownerOf(aapl), 'a pair it owned from an earlier run').toBe('candles');
  });

  it('decides nothing on orders it could not read, and says so', async () => {
    const {broker, decided, failures, minute, runtime} = createAccount();
    await runtime.addOnCandles(
      strategy(decided, () => []),
      {id: 'candles', pair: aapl}
    );
    vi.spyOn(broker, 'getOpenOrders').mockRejectedValueOnce(new Error('timeout'));

    await minute(1, '100');

    expect(decided, 'an unread book is not an empty one').toEqual([]);
    expect(failures).toEqual([expect.stringMatching(/could not be read/)]);
  });

  it('refuses a decision about a pair other than its own', async () => {
    const {broker, decided, failures, minute, runtime} = createAccount();
    const msft = new TradingPair('MSFT', 'USD');
    await runtime.addOnCandles(
      strategy(decided, () => [{orders: [buy], pair: msft}]),
      {id: 'candles', pair: aapl}
    );

    await minute(1, '100');

    expect(await broker.getOpenOrders(msft)).toEqual([]);
    expect(failures).toEqual([expect.stringMatching(/decided about MSFT\/USD/)]);
  });

  it('reports a candle that is not one minute long instead of losing it', async () => {
    const {broker, decided, failures, runtime} = createAccount();
    await runtime.addOnCandles(
      strategy(decided, () => []),
      {id: 'candles', pair: aapl}
    );

    broker.emit(StreamingBroker.TOPIC, {...candle(1, '100'), sizeInMillis: 300_000});
    await runtime.settled('candles');

    expect(failures).toEqual([expect.stringMatching(/1-minute candles/)]);
  });
});

describe('OrdersAwaitingFill', () => {
  const order = {id: 'buy-1', side: OrderSide.BUY} as const satisfies Pick<PendingOrder, 'id' | 'side'>;

  it('counts an order of its own that left the book as working until its fill had time to be reported', () => {
    const awaiting = new OrdersAwaitingFill([]);
    awaiting.note([{...order, pair: aapl, size: '1', type: OrderType.MARKET}]);

    expect(awaiting.sidesWorking([], START).has(OrderSide.BUY), 'gone from the book just now').toBe(true);
    expect(awaiting.sidesWorking([], START + 119_000).has(OrderSide.BUY), 'still within two minutes').toBe(true);
    expect(awaiting.sidesWorking([], START + 120_000).has(OrderSide.BUY), 'its fill would have come by now').toBe(
      false
    );
  });

  it('counts only its own orders, not one placed by hand on the instrument', () => {
    const awaiting = new OrdersAwaitingFill([]);
    const byHand = {...order, id: 'by-hand', pair: aapl, size: '1', type: OrderType.MARKET} as const;

    expect(awaiting.sidesWorking([byHand], START).size).toBe(0);
    expect(awaiting.claim({...fillOf(byHand)}), 'not its fill').toBe(false);
  });
});

function fillOf(placed: Pick<PendingOrder, 'id' | 'side'>): Fill {
  return {
    created_at: new Date(START).toISOString(),
    fee: '0',
    feeAsset: 'USD',
    order_id: placed.id,
    pair: aapl,
    position: 'LONG',
    price: '100',
    side: placed.side,
    size: '1',
  };
}
