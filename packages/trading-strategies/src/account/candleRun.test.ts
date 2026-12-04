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
    await vi.waitFor(() => expect(decided.length).toBeGreaterThanOrEqual(index));
    await runtime.settled('candles');
  };
  const decided: CandleContext[] = [];
  return {broker, decided, ledger, minute, runtime};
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

describe('AccountRuntime on candles', () => {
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
