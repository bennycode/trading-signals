import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle, Fill, PendingOrder} from '@typedtrader/exchange';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import {AccountLedger} from './AccountLedger.js';
import {AccountRuntime} from './AccountRuntime.js';
import type {CandleContext, CandleStrategy, Decision} from './AccountRuntime.js';
import {OrdersAwaitingFill} from './fillGrace.js';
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

  it('does not start on a pair it did not own while orders it did not place rest there', async () => {
    const {broker, decided, ledger, runtime} = createAccount();
    const resting = await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});

    await expect(
      runtime.addOnCandles(
        strategy(decided, () => []),
        {id: 'candles', pair: aapl}
      )
    ).rejects.toThrow(resting.id);

    expect(ledger.ownerOf(aapl), 'the pair is given back').toBeUndefined();
  });

  it('does not take an order resting by hand for its own when it starts again on its pair', async () => {
    const {broker, decided, ledger, minute, runtime} = createAccount();
    await ledger.claim(aapl, 'candles');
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

describe('AccountRuntime on candles, second review', {concurrent: false}, () => {
  const limitAt = (price: string, side: OrderSide = OrderSide.BUY) =>
    ({
      advice: {amount: '1', amountIn: 'base', price, side, type: OrderType.LIMIT},
      slot: 'order',
    }) as const;

  it('fails a stop it cannot verify, instead of reporting the book clear', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const stop = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limitAt('50')], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');
    vi.spyOn(broker, 'listBalances').mockRejectedValueOnce(new Error('unreachable'));

    await expect(stop({cancelOpenOrders: true})).rejects.toThrow('unreachable');
    expect(await broker.getOpenOrders(aapl), 'its limit is still there').toHaveLength(1);
  });

  it('does not take a fill by hand for the fill of its own lost placement', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('90')], pair}] : []));
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    const place = broker.placeLimitOrder.bind(broker);
    vi.spyOn(broker, 'placeLimitOrder').mockImplementationOnce(async (...args) => {
      await place(...args);
      throw Object.assign(new Error('timeout of 30000ms exceeded'), {status: 0});
    });
    await minute(1, '100');

    await broker.placeLimitOrder(aapl, {price: '95', side: OrderSide.BUY, size: '1'});
    await minute(2, '80');

    expect(buyer.fills, 'its own lost limit filled, and so did the one placed by hand beside it').toHaveLength(1);
  });

  it('keeps a fill it could not hand over, and hands it over on the next minute', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('90')], pair}] : []));
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    await minute(1, '100');
    const balances = broker.listBalances.bind(broker);
    // The read after the fill fails once; the candle's own read succeeds.
    vi.spyOn(broker, 'listBalances')
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockImplementation(() => balances());

    await minute(2, '80');
    await minute(3, '80');

    expect(buyer.fills, 'its limit at 90').toHaveLength(1);
  });

  it('hears a fill that lands while it starts up, before it read its orders', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const first = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limitAt('90')], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');
    await first();
    const rules = Promise.withResolvers<void>();
    const getRules = broker.getTradingRules.bind(broker);
    vi.spyOn(broker, 'getTradingRules').mockImplementationOnce(async pair => {
      await rules.promise;
      return getRules(pair);
    });
    const again = strategy(decided, () => []);

    const started = runtime.addOnCandles(again, {id: 'candles', pair: aapl});
    await vi.waitFor(() => expect(broker.getTradingRules).toHaveBeenCalled());
    broker.processCandle(candle(2, '80'));
    await new Promise(resolve => setTimeout(resolve, 10));
    rules.resolve();
    await started;
    await runtime.settled('candles');

    expect(again.fills, 'its limit at 90, which filled while it was starting').toHaveLength(1);
  });

  it('keeps its id until it has stopped, so an old handle cannot stop a new run', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const stop = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limitAt('50')], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');
    vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);
    await expect(stop({cancelOpenOrders: true})).rejects.toThrow(/still being cancelled/);

    await expect(
      runtime.addOnCandles(
        strategy(decided, () => []),
        {id: 'candles', pair: aapl}
      )
    ).rejects.toThrow(/already running/);
    await stop({cancelOpenOrders: true}).catch(() => undefined);
    await stop({cancelOpenOrders: true});
    const next = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limitAt('60')], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(2, '100');
    await stop({cancelOpenOrders: true});

    expect(
      (await broker.getOpenOrders(aapl)).map(order => order.type === 'LIMIT' && order.price),
      'the new run keeps its order'
    ).toEqual(['60']);
    await next();
  });

  it('gives back a pair it just took when it cannot start, even with a position there', async () => {
    const {broker, decided, ledger, runtime} = createAccount();
    await broker.placeMarketOrder(aapl, {side: OrderSide.BUY, size: '100', sizeInCounter: true});
    broker.processCandle(candle(1, '100'));
    const broken = strategy(decided, () => []);
    broken.init = async () => {
      throw new Error('no history');
    };

    await expect(runtime.addOnCandles(broken, {id: 'candles', pair: aapl})).rejects.toThrow('no history');

    expect(ledger.ownerOf(aapl), 'a held position does not keep a failed start its owner').toBeUndefined();
  });

  it('keeps its pair while it wants nothing on it for a while', async () => {
    const {decided, ledger, minute, runtime} = createAccount();
    await runtime.addOnCandles(
      strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('50')], pair}] : [{orders: [], pair}])),
      {id: 'candles', pair: aapl}
    );

    await minute(1, '100');
    await minute(2, '100');

    expect(ledger.ownerOf(aapl), 'withdrawing its order is not giving its pair up').toBe('candles');
  });
});

describe('AccountRuntime on candles, third review', {concurrent: false}, () => {
  const limitAt = (price: string, amount = '1') =>
    ({
      advice: {amount, amountIn: 'base', price, side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    }) as const;
  const timedOut = () => Object.assign(new Error('timeout of 30000ms exceeded'), {status: 0});

  it('stops without waiting on itself when a strategy ends itself on a fill', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const ender = strategy(decided, ({pair}) => [{orders: [limitAt('90')], pair}]);
    const handle: {stop?: (options?: {cancelOpenOrders: boolean}) => Promise<void>} = {};
    ender.onFill = async () => {
      await handle.stop?.({cancelOpenOrders: true});
    };
    handle.stop = await runtime.addOnCandles(ender, {id: 'candles', pair: aapl});
    await minute(1, '100');

    await minute(2, '80');
    await vi.waitFor(async () =>
      expect(
        await runtime.addOnCandles(
          strategy(decided, () => []),
          {id: 'candles', pair: aapl}
        )
      ).toBeTypeOf('function')
    );

    expect(await broker.getOpenOrders(aapl), 'stopped and cleared, its id free again').toEqual([]);
  });

  it('lets go of the cash it held for a lost placement once its fill shows it went through', async () => {
    const {broker, decided, minute, router, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('90', '100')], pair}] : []));
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    const place = broker.placeLimitOrder.bind(broker);
    vi.spyOn(broker, 'placeLimitOrder').mockImplementationOnce(async (...args) => {
      await place(...args);
      throw timedOut();
    });
    await minute(1, '100');
    await minute(2, '80');
    const msft = new TradingPair('MSFT', 'USD');
    broker.processCandle({...candle(2, '10'), base: 'MSFT'});

    const [other] = await router.route('other', msft, [{advice: limitAt('10', '150').advice, slot: 'entry'}]);

    expect(buyer.fills, 'its 100 shares at 90 or better').toHaveLength(1);
    expect(other?.status, 'the 2000 left after paying 8000 is free again for 1500 of MSFT').toBe('placed');
  });

  it('gives back only the pair a failed start took, not one it already owned', async () => {
    const {decided, ledger, runtime} = createAccount();
    const msft = new TradingPair('MSFT', 'USD');
    await ledger.claim(msft, 'candles');
    const broken = strategy(decided, () => []);
    broken.init = async () => {
      throw new Error('no history');
    };

    await expect(runtime.addOnCandles(broken, {id: 'candles', pair: aapl})).rejects.toThrow('no history');

    expect([ledger.ownerOf(aapl), ledger.ownerOf(msft)]).toEqual([undefined, 'candles']);
  });

  it('does not hand a fill over twice when the strategy failed while taking it', async () => {
    const {decided, failures, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('90')], pair}] : []));
    const heard = buyer.onFill;
    buyer.onFill = async (fill, state) => {
      await heard?.(fill, state);
      throw new Error('could not save');
    };
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    await minute(1, '100');

    await minute(2, '80');
    await minute(3, '80');

    expect(buyer.fills, 'counted once, even though it said it failed').toHaveLength(1);
    expect(failures).toEqual(['could not save']);
  });

  it('still hears its fills while a cancel on stop is unconfirmed', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => [{orders: [limitAt('90')], pair}]);
    const stop = await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    await minute(1, '100');
    vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);
    await expect(stop({cancelOpenOrders: true})).rejects.toThrow(/still being cancelled/);

    broker.processCandle(candle(2, '80'));
    await vi.waitFor(() => expect(buyer.fills, 'its limit filled before the cancel landed').toHaveLength(1));
  });

  it('does not buy again on a decision made before its lost buy turned out to have filled', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => {
      if (decided.length === 2) {
        broker.processCandle(candle(2, '80'));
      }
      return [{orders: [limitAt('90')], pair}];
    });
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    const place = broker.placeLimitOrder.bind(broker);
    vi.spyOn(broker, 'placeLimitOrder').mockImplementationOnce(async (...args) => {
      await place(...args);
      throw timedOut();
    });
    await minute(1, '100');
    vi.spyOn(broker, 'getOpenOrders').mockResolvedValueOnce([]);

    await minute(2, '100');

    expect(await broker.getOpenOrders(aapl), 'its decision never saw the fill, so it decides again first').toEqual([]);
  });

  it('still tells the fill of a lost buy for its own after reading the account failed while taking it', async () => {
    const {broker, decided, failures, minute, router, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('90')], pair}] : []));
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    const place = broker.placeLimitOrder.bind(broker);
    vi.spyOn(broker, 'placeLimitOrder').mockImplementationOnce(async (...args) => {
      await place(...args);
      throw timedOut();
    });
    await minute(1, '100');
    const list = broker.listBalances.bind(broker);
    vi.spyOn(broker, 'listBalances').mockImplementationOnce(list).mockRejectedValueOnce(new Error('balances are down'));

    await minute(2, '80');

    expect(failures, 'the first try at handing it over').toContain('balances are down');
    expect(buyer.fills, 'its journal entry was gone by the second try').toHaveLength(1);
    expect(await router.placedBy('other', aapl, buyer.fills[0]?.order_id ?? ''), 'and no other strategy').toBe(false);
  });

  it('hands over a fill still queued before it reports a stop as done', async () => {
    const {broker, decided, failures, minute, runtime} = createAccount();
    const buyer = strategy(decided, ({pair}) => (decided.length === 1 ? [{orders: [limitAt('90')], pair}] : []));
    const stop = await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});
    await minute(1, '100');
    vi.spyOn(broker, 'listBalances').mockRejectedValueOnce(new Error('balances are down'));
    broker.processCandle(candle(2, '80'));
    await runtime.settled('candles');

    await stop();

    expect(failures).toEqual(['balances are down']);
    expect(buyer.fills, 'its last fill, though no candle came after it').toHaveLength(1);
  });

  it('stops reading the orders of a pair a failed start gave back', async () => {
    const {decided, ledger, runtime} = createAccount();
    const broken = strategy(decided, () => []);
    broken.init = async () => {
      throw new Error('no history');
    };

    await expect(runtime.addOnCandles(broken, {id: 'candles', pair: aapl})).rejects.toThrow('no history');

    expect((await ledger.read()).openOrders.has('AAPL/USD')).toBe(false);
  });
});

describe('AccountRuntime on candles, when it stops', {concurrent: false}, () => {
  it('tells when a run asked to stop from inside its own turn has stopped for good', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const ender = strategy(decided, ({pair}) => [{orders: [limit], pair}]);
    const handle: {stop?: (options?: {cancelOpenOrders: boolean}) => Promise<void>} = {};
    const stopped: string[] = [];
    ender.onFill = async () => {
      await handle.stop?.({cancelOpenOrders: true});
      void runtime.stopped('candles').then(() => stopped.push('done'));
    };
    handle.stop = await runtime.addOnCandles(ender, {id: 'candles', pair: aapl});
    await minute(1, '100');
    vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);

    await minute(2, '80');
    await runtime.settled('candles');

    expect(stopped, 'its cancel was not confirmed, so it has not stopped').toEqual([]);
    await handle.stop({cancelOpenOrders: true});
    await vi.waitFor(() => expect(stopped).toEqual(['done']));
  });

  it('cancels its orders when a stop asking for it comes while one that did not is under way', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const stop = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limit], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');

    const keeping = stop({cancelOpenOrders: false});
    const removing = stop({cancelOpenOrders: true});
    await Promise.all([keeping, removing]);

    expect(await broker.getOpenOrders(aapl), 'removed, so its limit is gone').toEqual([]);
  });

  it('does not start on a pair whose open orders cannot be read', async () => {
    const {broker, decided, ledger, runtime} = createAccount();
    vi.spyOn(broker, 'getOpenOrders').mockRejectedValue(new Error('down'));

    await expect(
      runtime.addOnCandles(
        strategy(decided, () => []),
        {id: 'candles', pair: aapl}
      )
    ).rejects.toThrow(/could not be read/);

    expect(ledger.ownerOf(aapl), 'the pair is given back').toBeUndefined();
  });

  it('clears a strategy that is not running: its orders off the book, its pair free', async () => {
    const {broker, ledger, router, runtime} = createAccount();
    const limit = {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT} as const;
    await router.route('gone', aapl, [{advice: limit, slot: 'order'}]);

    await runtime.clear('gone', aapl);

    expect(await broker.getOpenOrders(aapl)).toEqual([]);
    expect(ledger.ownerOf(aapl)).toBeUndefined();
  });

  it('keeps a strategy that is not running while its orders are still being cancelled', async () => {
    const {broker, ledger, router, runtime} = createAccount();
    const limit = {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT} as const;
    await router.route('gone', aapl, [{advice: limit, slot: 'order'}]);
    vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);

    await expect(runtime.clear('gone', aapl)).rejects.toThrow(/still being cancelled/);

    expect(ledger.ownerOf(aapl), 'still its own, to be cleared again').toBe('gone');
  });

  it('tells a stop that could not finish to whoever waits for it', async () => {
    const {broker, decided, minute, runtime} = createAccount();
    const limit = {
      advice: {amount: '1', amountIn: 'base', price: '90', side: OrderSide.BUY, type: OrderType.LIMIT},
      slot: 'order',
    } as const;
    const stop = await runtime.addOnCandles(
      strategy(decided, ({pair}) => [{orders: [limit], pair}]),
      {id: 'candles', pair: aapl}
    );
    await minute(1, '100');
    vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);
    const waiting = runtime.stopped('candles');

    await expect(stop({cancelOpenOrders: true})).rejects.toThrow(/still being cancelled/);

    await expect(waiting).rejects.toThrow(/still being cancelled/);
  });

  it('clears a strategy whose pair another strategy owns without touching that pair', async () => {
    const {ledger, router, runtime} = createAccount();
    await ledger.claim(aapl, 'owner');
    const route = vi.spyOn(router, 'route');

    await runtime.clear('gone', aapl);

    expect(route, 'it never held anything there').not.toHaveBeenCalled();
    expect(ledger.ownerOf(aapl)).toBe('owner');
  });

  it('clears a strategy that never placed an order without asking the broker about its pair', async () => {
    const {broker, ledger, runtime} = createAccount();
    await ledger.claim(aapl, 'gone');
    const rules = vi.spyOn(broker, 'getTradingRules').mockRejectedValue(new Error('unknown symbol'));

    await runtime.clear('gone', aapl);

    expect(rules, 'a pair it could never trade does not keep it from going').not.toHaveBeenCalled();
    expect(ledger.ownerOf(aapl)).toBeUndefined();
  });

  it('checks for orders it did not place on a pair whose owner let go while it started', async () => {
    const {broker, decided, ledger, runtime} = createAccount();
    await ledger.claim(aapl, 'previous');
    const resting = await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});
    const rules = broker.getTradingRules.bind(broker);
    vi.spyOn(broker, 'getTradingRules').mockImplementationOnce(async pair => {
      await ledger.disown('previous');
      return rules(pair);
    });

    await expect(
      runtime.addOnCandles(
        strategy(decided, () => []),
        {id: 'candles', pair: aapl}
      )
    ).rejects.toThrow(resting.id);

    expect(ledger.ownerOf(aapl), 'the pair it took is given back').toBeUndefined();
  });

  it("stops reading the orders of a removed strategy's pairs nobody owns now", async () => {
    const {broker, ledger, runtime} = createAccount();
    await ledger.claim(aapl, 'gone');
    ledger.follow(aapl);
    const read = vi.spyOn(broker, 'getOpenOrders');

    await runtime.remove('gone');
    await ledger.read();

    expect(read, 'its pair is no longer read').not.toHaveBeenCalledWith(aapl);
  });

  it('tells at once about a strategy that is not running', async () => {
    const {runtime} = createAccount();

    await expect(runtime.stopped('nobody')).resolves.toBeUndefined();
  });

  it('reports a refused order apart from a failure', async () => {
    const {decided, minute, runtime} = createAccount();
    const refused: string[] = [];
    runtime.on('refused', (_id, error) => refused.push(error.message));
    const buyer = strategy(decided, ({pair}) => [
      {
        orders: [{advice: {amount: '1', amountIn: 'base', side: OrderSide.BUY, type: OrderType.MARKET}, slot: 'order'}],
        pair,
      },
    ]);
    await runtime.addOnCandles(buyer, {id: 'candles', pair: aapl});

    await minute(1, '100');

    expect(refused, 'a buy of shares at market that names no price').toHaveLength(1);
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

  it('forgets an order a day after it left the book, since no fill report is that late', () => {
    const awaiting = new OrdersAwaitingFill([]);
    const placed = {...order, pair: aapl, size: '1', type: OrderType.MARKET} as const;
    awaiting.note([placed]);
    awaiting.sidesWorking([], START);

    awaiting.sidesWorking([], START + 24 * 60 * 60_000 - 1);
    const kept = awaiting.has(fillOf(placed));
    awaiting.sidesWorking([], START + 24 * 60 * 60_000);

    expect(kept, 'still waited for just short of a day').toBe(true);
    expect(awaiting.has(fillOf(placed))).toBe(false);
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
