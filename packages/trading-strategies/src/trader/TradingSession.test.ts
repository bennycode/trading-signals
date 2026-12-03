import Big from 'big.js';
import type {Mock} from 'vitest';
import {EventEmitter} from 'node:events';
import {AlpacaBroker, OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Balance, Candle, Fill, PendingLimitOrder, PendingMarketOrder} from '@typedtrader/exchange';
import {callArgs} from '../engine/testing.js';
import {TradingSession} from './TradingSession.js';
import {OrderSizeBelowMinimumError} from './OrderSizeBelowMinimumError.js';
import {AllAvailableAmount} from './TradingSessionTypes.js';
import type {OrderAdvice, StrategyAdvice, TradingSessionBroker, TradingSessionStrategy} from './TradingSessionTypes.js';

const pair = new TradingPair('TSLA', 'USD');

const sampleFill: Fill = {
  created_at: '2024-01-01T00:00:00.000Z',
  fee: '0.01',
  feeAsset: 'USD',
  order_id: 'order-1',
  pair,
  position: OrderPosition.LONG,
  price: '250.00',
  side: OrderSide.BUY,
  size: '1',
};

const sampleCandle: Candle = {
  base: 'TSLA',
  close: '253.00',
  counter: 'USD',
  high: '255.00',
  low: '248.00',
  open: '250.00',
  openTimeInISO: '2024-01-01T00:00:00.000Z',
  openTimeInMillis: 1704067200000,
  sizeInMillis: 60_000,
  volume: '1000',
};

/** What the broker reports it is holding: `hold` is base reserved against an unfilled order. */
function balanceSnapshot(base: string, counter: string, baseOnHold = '0'): Balance[] {
  return [
    {available: base, currency: pair.base, hold: baseOnHold, position: OrderPosition.LONG},
    {available: counter, currency: pair.counter, hold: '0', position: OrderPosition.LONG},
  ];
}

function createMockExchange() {
  return Object.assign(new EventEmitter(), {
    cancelOpenOrders: vi.fn().mockResolvedValue([]),
    getAvailableBalances: vi.fn().mockResolvedValue({base: new Big('10'), counter: new Big('5000')}),
    getFeeRates: vi.fn().mockResolvedValue(AlpacaBroker.DEFAULT_CRYPTO_FEE_RATES),
    getFills: vi.fn().mockResolvedValue([sampleFill]),
    getLatestCandle: vi.fn().mockResolvedValue(sampleCandle),
    getOpenOrders: vi.fn<TradingSessionBroker['getOpenOrders']>().mockResolvedValue([]),
    getRecentCandles: vi.fn().mockResolvedValue([]),
    getTradingRules: vi
      .fn<TradingSessionBroker['getTradingRules']>()
      .mockImplementation(async asked => ({...AlpacaBroker.DEFAULT_FRACTIONAL_TRADING_RULES, pair: asked})),
    listBalances: vi.fn<TradingSessionBroker['listBalances']>().mockResolvedValue(balanceSnapshot('10', '5000')),
    placeLimitOrder: vi.fn().mockResolvedValue({
      id: 'order-1',
      pair,
      price: '253.00',
      side: OrderSide.SELL,
      size: '10',
      type: OrderType.LIMIT,
    } satisfies PendingLimitOrder),
    placeMarketOrder: vi.fn<TradingSessionBroker['placeMarketOrder']>().mockResolvedValue({
      id: 'order-2',
      pair,
      side: OrderSide.BUY,
      size: '5000',
      type: OrderType.MARKET,
    } satisfies PendingMarketOrder),
    placeStopOrder: vi.fn<TradingSessionBroker['placeStopOrder']>().mockResolvedValue({
      id: 'order-3',
      pair,
      side: OrderSide.SELL,
      size: '10',
      stopPrice: '240.00',
      type: OrderType.STOP,
    }),
    unwatchCandles: vi.fn(),
    unwatchOrders: vi.fn(),
    watchCandles: vi.fn().mockResolvedValue('candle-topic-1'),
    watchOrders: vi.fn().mockResolvedValue('order-topic-1'),
  });
}

/** Wraps `toBeInstanceOf` in an assertion function so the check also narrows the type. */
function expectInstanceOf<T>(value: unknown, ctor: new (...args: never[]) => T): asserts value is T {
  expect(value).toBeInstanceOf(ctor);
}

function createMockStrategy(): TradingSessionStrategy & {
  onCandle: Mock<TradingSessionStrategy['onCandle']>;
  onFill: Mock<NonNullable<TradingSessionStrategy['onFill']>>;
} {
  return {
    onCandle: vi.fn<TradingSessionStrategy['onCandle']>().mockResolvedValue(undefined),
    onFill: vi.fn<NonNullable<TradingSessionStrategy['onFill']>>().mockResolvedValue(undefined),
  };
}

describe('TradingSession', {concurrent: false}, () => {
  let exchange: ReturnType<typeof createMockExchange>;
  let strategy: ReturnType<typeof createMockStrategy>;
  let session: TradingSession;

  beforeEach(() => {
    vi.clearAllMocks();
    exchange = createMockExchange();
    strategy = createMockStrategy();
    session = new TradingSession({broker: exchange, pair, strategy});
  });

  describe('start', () => {
    it('initializes state and subscribes to WebSocket topics', async () => {
      const onStarted = vi.fn();
      session.on('started', onStarted);

      await session.start();

      expect(exchange.getTradingRules).toHaveBeenCalledWith(pair);
      expect(exchange.getFeeRates).toHaveBeenCalledWith(pair);
      expect(exchange.getOpenOrders).toHaveBeenCalledWith(pair);
      expect(exchange.listBalances).toHaveBeenCalled();
      expect(exchange.getFills).toHaveBeenCalledWith(pair);
      expect(exchange.watchCandles).toHaveBeenCalledWith(pair, 60_000, expect.any(String));
      expect(exchange.watchOrders).toHaveBeenCalled();
      expect(session.running).toBe(true);
      expect(onStarted).toHaveBeenCalledTimes(1);
    });

    it('warms up the strategy from history before subscribing to live candles', async () => {
      const init = vi.fn<NonNullable<TradingSessionStrategy['init']>>().mockResolvedValue(undefined);
      const warmStrategy = {init, onCandle: vi.fn().mockResolvedValue(undefined)};
      const warmSession = new TradingSession({broker: exchange, pair, strategy: warmStrategy});

      await warmSession.start();

      expect(init).toHaveBeenCalledTimes(1);

      /*
       * init receives the broker as a read-only data source plus the session's pair, so the strategy
       * can pull history with a count + interval and never has to compute calendar windows.
       */
      const [market, initPair] = callArgs(init);
      expect(initPair, 'init is handed the session pair').toBe(pair);

      await market.getRecentCandles(pair, 300, 86_400_000);
      expect(exchange.getRecentCandles).toHaveBeenCalledWith(pair, 300, 86_400_000);
    });

    it('throws if already running', async () => {
      await session.start();
      await expect(session.start()).rejects.toThrow('TradingSession is already running');
    });

    it('picks up all previously placed open orders', async () => {
      const existingOrders: PendingLimitOrder[] = [
        {
          id: 'previous-order-1',
          pair,
          price: '240.00',
          side: OrderSide.BUY,
          size: '5',
          type: OrderType.LIMIT,
        },
        {
          id: 'previous-order-2',
          pair,
          price: '260.00',
          side: OrderSide.SELL,
          size: '3',
          type: OrderType.LIMIT,
        },
      ];
      exchange.getOpenOrders.mockResolvedValue(existingOrders);

      await session.start();

      exchange.listBalances.mockResolvedValue(balanceSnapshot('15', '3800'));
      const onFill = vi.fn();
      session.on('fill', onFill);

      // Fill for the second open order is recognized
      const fill: Fill = {...sampleFill, order_id: 'previous-order-2', side: OrderSide.SELL};
      exchange.emit('order-topic-1', fill);

      await vi.waitFor(() => expect(strategy.onFill).toHaveBeenCalled());
      expect(onFill, 'the session reports the fill it recognised').toHaveBeenCalledTimes(1);
    });
  });

  describe('candle handling', () => {
    it('forwards candles to strategy', async () => {
      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(1));

      const [batchedCandle, state] = callArgs(strategy.onCandle);
      expect(batchedCandle.close).toBeInstanceOf(Big);
      expect(batchedCandle.close.eq('253.00')).toBe(true);
      expect(state.baseBalance.eq('10')).toBe(true);
      expect(state.counterBalance.eq('5000')).toBe(true);
      expect(state.lastOrderSide).toBe(OrderSide.BUY);
    });

    it('hands candles to the strategy in the order they arrived', async () => {
      /*
       * Two candles arrive while the broker is answering the first one's balance read. Nothing
       * awaits an event listener, so without a queue of its own the session would judge whichever
       * read came back first — feeding the indicators a later candle before an earlier one.
       */
      const second: Candle = {
        ...sampleCandle,
        close: '260.00',
        openTimeInMillis: sampleCandle.openTimeInMillis + 60_000,
      };

      await session.start();

      let answered = 0;
      exchange.listBalances.mockImplementation(async () => {
        answered += 1;
        // The first candle's read is the slow one, so answering in order would reverse the candles.
        await new Promise(resolve => setTimeout(resolve, answered === 1 ? 40 : 0));
        return balanceSnapshot('10', '5000');
      });

      exchange.emit('candle-topic-1', sampleCandle);
      exchange.emit('candle-topic-1', second);
      await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(2));

      expect(
        strategy.onCandle.mock.calls.map(([candle]) => candle.close.toFixed()),
        'the strategy sees the earlier candle first, however long its balance read took'
      ).toStrictEqual(['253', '260']);
    });

    it('emits candle event', async () => {
      const onCandle = vi.fn();
      session.on('candle', onCandle);
      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(onCandle).toHaveBeenCalledTimes(1));
    });
  });

  describe('order execution', () => {
    it('places a MARKET BUY when strategy returns advice', async () => {
      const advice: OrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'counter',
        side: OrderSide.BUY,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));

      expect(exchange.placeMarketOrder).toHaveBeenCalledWith(pair, {
        side: OrderSide.BUY,
        size: '5000',
        sizeInCounter: true,
      });
    });

    it('places a LIMIT SELL with precision-applied price', async () => {
      const advice: OrderAdvice = {
        amount: '5.5678',
        amountIn: 'base',
        price: '253.456',
        side: OrderSide.SELL,
        type: OrderType.LIMIT,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeLimitOrder).toHaveBeenCalledTimes(1));

      /*
       * base_increment=0.000000001 → 5.5678 stays 5.5678
       * counter_increment=0.01 → 253.456 rounds down to 253.45
       */
      expect(exchange.placeLimitOrder).toHaveBeenCalledWith(pair, {
        price: '253.45',
        side: OrderSide.SELL,
        size: '5.5678',
      });
    });

    it('resolves null amount SELL to full base balance', async () => {
      const advice: OrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'base',
        side: OrderSide.SELL,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));

      // base balance=10, base_increment=0.001 → 10
      expect(exchange.placeMarketOrder).toHaveBeenCalledWith(pair, {
        side: OrderSide.SELL,
        size: '10',
        sizeInCounter: false,
      });
    });

    it('resolves null amount LIMIT BUY to counter balance / price', async () => {
      const advice: OrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'base',
        price: '250',
        side: OrderSide.BUY,
        type: OrderType.LIMIT,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeLimitOrder).toHaveBeenCalledTimes(1));

      /*
       * The full counter balance is reduced by the limit fee (0.15%) before sizing, because
       * fees are charged on top of the notional and would otherwise exceed the balance:
       * counter=5000 → 5000/1.0015 = 4992.51… → /250 = 19.9700449326…, base_increment=0.000000001
       */
      expect(exchange.placeLimitOrder).toHaveBeenCalledWith(pair, {
        price: '250',
        side: OrderSide.BUY,
        size: '19.970044932',
      });
    });

    it('keeps a pending order tracked when it fills in the race window before being canceled', async () => {
      const advice: OrderAdvice = {
        amount: '1',
        amountIn: 'base',
        price: new Big('250'),
        side: OrderSide.SELL,
        type: OrderType.LIMIT,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeLimitOrder).toHaveBeenCalledTimes(1));

      // A different price, so this is a new order rather than the one already working.
      strategy.onCandle.mockResolvedValue({...advice, price: new Big('260')});

      /*
       * Race window: the order filled on the exchange before our cancel reached it,
       * so cancelOpenOrders has no IDs to return. The order must stay tracked so the
       * late FILL websocket event still matches.
       */
      exchange.cancelOpenOrders.mockResolvedValueOnce([]);
      exchange.placeLimitOrder.mockResolvedValueOnce({
        id: 'order-1-replacement',
        pair,
        price: '253.00',
        side: OrderSide.SELL,
        size: '10',
        type: OrderType.LIMIT,
      } satisfies PendingLimitOrder);

      const onFill = vi.fn();
      const onOrderFilled = vi.fn();
      session.on('fill', onFill);
      session.on('orderFilled', onOrderFilled);

      // Next candle: cancel-and-replace cycle runs, but order-1 stays in pendingOrders
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeLimitOrder).toHaveBeenCalledTimes(2));

      // The late FILL event for order-1 finally arrives and is processed
      const lateFill: Fill = {...sampleFill, order_id: 'order-1', side: OrderSide.SELL};
      exchange.emit('order-topic-1', lateFill);

      await vi.waitFor(() => expect(onOrderFilled).toHaveBeenCalledTimes(1));
      expect(onFill).toHaveBeenCalledWith(lateFill);
      expect(strategy.onFill).toHaveBeenCalledWith(lateFill, expect.anything());
    });

    it('cancels existing order before placing a new one', async () => {
      const advice: OrderAdvice = {
        amount: '100',
        amountIn: 'counter',
        side: OrderSide.BUY,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      // First candle → places order
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));

      // cancelOpenOrders was called once during start, reset to track new calls
      const cancelCallsAfterStart = exchange.cancelOpenOrders.mock.calls.length;

      // Second candle, asking for something else → cancel the pending order first
      strategy.onCandle.mockResolvedValue({...advice, amount: '200'});
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(2));

      // One extra cancel call for clearing the pending order
      expect(exchange.cancelOpenOrders.mock.calls.length).toBeGreaterThan(cancelCallsAfterStart);
    });

    it('leaves an order that is already working for the same advice alone', async () => {
      /*
       * A rule priced off a fill matches on every candle until its order fills. Cancelling and
       * re-placing the identical order would lose its place in the exchange's queue and announce
       * a trade the user has already been told about.
       */
      const advice: OrderAdvice = {
        amount: '1',
        amountIn: 'base',
        price: new Big('253'),
        reason: 'Scalp sell: fill 250 + offset 3',
        side: OrderSide.SELL,
        type: OrderType.LIMIT,
      };
      strategy.onCandle.mockResolvedValue(advice);
      const onMessage = vi.fn();
      session.on('message', onMessage);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeLimitOrder).toHaveBeenCalledTimes(1));
      const cancelCallsAfterFirstOrder = exchange.cancelOpenOrders.mock.calls.length;

      // The broker now reports that order as working, which is what keeping it depends on.
      exchange.getOpenOrders.mockResolvedValue([
        {id: 'order-1', pair, price: '253.00', side: OrderSide.SELL, size: '1', type: OrderType.LIMIT},
      ]);

      exchange.emit('candle-topic-1', sampleCandle);
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(3));

      expect(exchange.placeLimitOrder, 'the resting order stays as it is').toHaveBeenCalledTimes(1);
      expect(exchange.cancelOpenOrders.mock.calls.length, 'and is never cancelled to be re-placed').toBe(
        cancelCallsAfterFirstOrder
      );
      expect(onMessage, 'the reason is reported once, for the order that was actually placed').toHaveBeenCalledTimes(1);
    });

    it('places a floor once, however many candles advise it', async () => {
      strategy.onCandle.mockResolvedValue({
        amount: AllAvailableAmount,
        amountIn: 'base',
        side: OrderSide.SELL,
        stopPrice: '240',
        type: OrderType.STOP,
      });

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeStopOrder).toHaveBeenCalledTimes(1));

      // The stop now holds the whole position, which is how the broker reports a resting sell.
      exchange.listBalances.mockResolvedValue(balanceSnapshot('0', '5000', '10'));
      exchange.getOpenOrders.mockResolvedValue([
        {id: 'order-3', pair, side: OrderSide.SELL, size: '10', stopPrice: '240.00', type: OrderType.STOP},
      ]);

      exchange.emit('candle-topic-1', sampleCandle);
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(3));

      expect(
        exchange.placeStopOrder,
        'a floor cancelled and re-sent every candle is briefly no floor at all'
      ).toHaveBeenCalledTimes(1);
    });
  });

  describe('an order that leaves the book', () => {
    const restingSell: PendingLimitOrder = {
      id: 'order-1',
      pair,
      price: '253.00',
      side: OrderSide.SELL,
      size: '1',
      type: OrderType.LIMIT,
    };
    const advice: OrderAdvice = {
      amount: '1',
      amountIn: 'base',
      price: new Big('253'),
      side: OrderSide.SELL,
      type: OrderType.LIMIT,
    };

    /**
     * Places the order, then feeds the book readings given, one minute-candle each, and answers
     * the state the last of them was judged on. Each candle moves the clock the grace is measured
     * by, which is what makes "has its fill had time to arrive" a question about elapsed time.
     */
    async function placeThenRead(...books: PendingLimitOrder[][]) {
      strategy.onCandle.mockResolvedValue(advice);
      await session.start();

      const minute = (index: number): Candle => ({
        ...sampleCandle,
        openTimeInISO: new Date(sampleCandle.openTimeInMillis + index * 60_000).toISOString(),
        openTimeInMillis: sampleCandle.openTimeInMillis + index * 60_000,
      });

      exchange.emit('candle-topic-1', minute(0));
      await vi.waitFor(() => expect(exchange.placeLimitOrder).toHaveBeenCalledTimes(1));

      let candles = 1;
      for (const book of books) {
        exchange.getOpenOrders.mockResolvedValue(book);
        exchange.emit('candle-topic-1', minute(candles));
        candles += 1;
        await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(candles));
      }

      return callArgs(strategy.onCandle, candles - 1)[1];
    }

    it('is still working while its fill could still be reported', async () => {
      const state = await placeThenRead([restingSell], []);

      expect(
        state.hasOutstandingSell,
        'a filled order leaves the book when it fills, which is before its fill is reported'
      ).toBe(true);
    });

    it('is working again when the next reading lists it', async () => {
      const state = await placeThenRead([], [restingSell], []);

      expect(state.hasOutstandingSell, 'the absence was a gap in the book, not the end of the order').toBe(true);
    });

    it('stops working once its fill has had time to be reported', async () => {
      const state = await placeThenRead([], [], []);

      expect(
        state.hasOutstandingSell,
        'a day order expires overnight and anyone can cancel one by hand, which no fill will ever explain'
      ).toBe(false);
    });

    it('is still working when two readings fall inside the same fill-report window', async () => {
      const state = await placeThenRead([], []);

      expect(
        state.hasOutstandingSell,
        'two readings a minute apart say nothing about a broker that reports fills once a minute'
      ).toBe(true);
    });

    it('still reports a fill that arrives after it stopped working', async () => {
      /*
       * The advice keeps matching, so once the first order is written off a replacement goes out.
       * Giving that one an id of its own leaves the late fill recognisable only if the order it
       * belongs to is still remembered.
       */
      exchange.placeLimitOrder.mockResolvedValueOnce(restingSell).mockResolvedValue({...restingSell, id: 'order-2'});

      await placeThenRead([], [], [], []);

      const onOrderFilled = vi.fn();
      session.on('orderFilled', onOrderFilled);

      const lateFill: Fill = {...sampleFill, order_id: 'order-1', side: OrderSide.SELL};
      exchange.emit('order-topic-1', lateFill);

      await vi.waitFor(() => expect(onOrderFilled).toHaveBeenCalledTimes(1));
      expect(
        strategy.onFill,
        'the notification carries the price it sold at, which is lost if the order is not recognised'
      ).toHaveBeenCalledWith(lateFill, expect.anything());
    });

    it('keeps a restored order that the first advice asks for again', async () => {
      /*
       * A session that restarts onto its own resting order never placed it, so the only thing that
       * says it is working for this advice is the broker's book.
       */
      exchange.getOpenOrders.mockResolvedValue([restingSell]);
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(1));

      expect(exchange.placeLimitOrder, 'the order it would place is already on the book').not.toHaveBeenCalled();
      expect(exchange.cancelOpenOrders, 'and it is not cancelled to be replaced by its twin').not.toHaveBeenCalled();
    });

    it('is not kept as the order a repeated advice can rest on', async () => {
      await placeThenRead([]);

      expect(
        exchange.placeLimitOrder,
        'the advice still matches, but the order it was placed for is not on the book to work for it'
      ).toHaveBeenCalledTimes(2);
    });
  });

  describe('fill handling', () => {
    it('updates state when matching fill arrives', async () => {
      const advice: OrderAdvice = {
        amount: '100',
        amountIn: 'counter',
        side: OrderSide.BUY,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      // Trigger an order
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));

      // Update balances for post-fill
      exchange.listBalances.mockResolvedValue(balanceSnapshot('10.4', '4900'));

      const onFill = vi.fn();
      session.on('fill', onFill);

      // Emit matching fill (order-2 = the market order id)
      const fill: Fill = {...sampleFill, order_id: 'order-2', side: OrderSide.BUY};
      exchange.emit('order-topic-1', fill);

      await vi.waitFor(() => expect(strategy.onFill).toHaveBeenCalled());
      const [forwardedFill, fillState] = callArgs(strategy.onFill);
      expect(forwardedFill).toEqual(fill);
      expect(fillState.baseBalance).toBeInstanceOf(Big);
      expect(fillState.counterBalance).toBeInstanceOf(Big);
      expect(fillState.lastOrderSide).toBe(OrderSide.BUY);
    });

    it('ignores fills with non-matching order ID', async () => {
      const advice: OrderAdvice = {
        amount: '100',
        amountIn: 'counter',
        side: OrderSide.BUY,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));

      const onFill = vi.fn();
      session.on('fill', onFill);

      // Emit fill with non-matching order ID
      const fill: Fill = {...sampleFill, order_id: 'unrelated-order'};
      exchange.emit('order-topic-1', fill);

      // Give it time to process, then verify no fill event
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(onFill).not.toHaveBeenCalled();
      expect(strategy.onFill).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('refuses to place an order when the available amount resolves to zero', async () => {
      /*
       * This can happen when the position is closed
       * outside the strategy and the strategy's persisted state hasn't caught up. The
       * session must drop the advice instead of forwarding a zero quantity to the broker.
       */
      exchange.listBalances.mockResolvedValue(balanceSnapshot('0', '5000'));
      exchange.getAvailableBalances.mockResolvedValue({base: new Big('0'), counter: new Big('5000')});
      const advice: OrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'base',
        side: OrderSide.SELL,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      const onError = vi.fn<(error: Error) => void>();
      session.on('error', onError);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));

      const [error] = callArgs(onError);
      expectInstanceOf(error, OrderSizeBelowMinimumError);
      expect(error.side).toBe(OrderSide.SELL);
      expect(error.amountIn).toBe('base');
      expect(error.size).toBe('0');
      expect(error.minimumSize).toBe('0.000000001');
      expect(exchange.placeMarketOrder).not.toHaveBeenCalled();
      expect(exchange.placeLimitOrder).not.toHaveBeenCalled();
    });

    it('emits error when order size is below minimum', async () => {
      /*
       * The fractional defaults set base_min_size == base_increment, leaving no room for a
       * positive-but-below-minimum size, so raise the minimum to exercise that branch.
       */
      exchange.getTradingRules.mockResolvedValue({
        ...AlpacaBroker.DEFAULT_FRACTIONAL_TRADING_RULES,
        base_min_size: '0.01',
        pair,
      });
      exchange.listBalances.mockResolvedValue(balanceSnapshot('0.001', '5000'));
      exchange.getAvailableBalances.mockResolvedValue({base: new Big('0.001'), counter: new Big('5000')});
      const advice: OrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'base',
        side: OrderSide.SELL,
        type: OrderType.MARKET,
      };
      strategy.onCandle.mockResolvedValue(advice);

      const onError = vi.fn<(error: Error) => void>();
      session.on('error', onError);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));

      const [error] = callArgs(onError);
      expectInstanceOf(error, OrderSizeBelowMinimumError);
      expect(error.side).toBe(OrderSide.SELL);
      expect(error.amountIn).toBe('base');
      expect(error.size).toBe('0.001');
      expect(error.minimumSize).toBe('0.01');
      expect(exchange.placeMarketOrder).not.toHaveBeenCalled();
    });

    it('emits error when strategy.onCandle throws', async () => {
      strategy.onCandle.mockRejectedValue(new Error('Strategy crashed'));

      const onError = vi.fn<(error: Error) => void>();
      session.on('error', onError);

      await session.start();

      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));

      expect(callArgs(onError)[0].message).toBe('Strategy crashed');
    });
  });

  describe('strategy messages', () => {
    it('relays strategy onMessage calls as session message events', () => {
      const onMessage = vi.fn();
      session.on('message', onMessage);

      strategy.onMessage?.('hello from strategy');

      expect(onMessage).toHaveBeenCalledTimes(1);
      expect(onMessage).toHaveBeenCalledWith('hello from strategy');
    });

    it('clears strategy.onMessage when the session stops', async () => {
      await session.start();
      expect(strategy.onMessage).toBeTypeOf('function');

      await session.stop();

      expect(strategy.onMessage).toBeUndefined();
    });
  });

  describe('stop', () => {
    it('cleans up subscriptions and emits stopped', async () => {
      const onStopped = vi.fn();
      session.on('stopped', onStopped);

      await session.start();
      await session.stop();

      expect(exchange.unwatchCandles).toHaveBeenCalledWith('candle-topic-1');
      expect(exchange.unwatchOrders).toHaveBeenCalledWith('order-topic-1');
      expect(session.running).toBe(false);
      expect(onStopped).toHaveBeenCalledTimes(1);
    });
  });

  describe('advice about more than one instrument', () => {
    const other = new TradingPair('SHOP', 'USD');

    it('places a list in the order it was given, so sells pay for the buys', async () => {
      strategy.onCandle.mockResolvedValue([
        {
          amount: '1',
          amountIn: 'base',
          pair: other,
          reason: 'left the ranking',
          side: OrderSide.SELL,
          type: OrderType.MARKET,
        },
        {
          amount: '2',
          amountIn: 'base',
          pair,
          reason: 'entered the ranking',
          side: OrderSide.BUY,
          type: OrderType.MARKET,
        },
      ]);

      await session.start();
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(2));

      const pairsTraded = exchange.placeMarketOrder.mock.calls.map(([tradedPair]) => tradedPair.base);
      expect(pairsTraded, 'a rebalance that bought before it sold would spend cash it has not raised').toEqual([
        'SHOP',
        pair.base,
      ]);
    });

    it('reads the rules of the instrument the advice names, not the one the session runs on', async () => {
      strategy.onCandle.mockResolvedValue({
        amount: '1',
        amountIn: 'base',
        pair: other,
        side: OrderSide.SELL,
        type: OrderType.MARKET,
      });

      await session.start();
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));

      expect(
        exchange.getTradingRules,
        'sizing an order by another instrument\u2019s minimum is how a venue rejects it'
      ).toHaveBeenCalledWith(other);
    });

    it('keeps one executor per instrument, so a monthly rebalance does not re-read the same rules', async () => {
      strategy.onCandle.mockResolvedValue([
        {amount: '1', amountIn: 'base', pair: other, side: OrderSide.SELL, type: OrderType.MARKET},
        {amount: '1', amountIn: 'base', pair: other, side: OrderSide.SELL, type: OrderType.MARKET},
      ]);

      await session.start();
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(2));

      const lookups = exchange.getTradingRules.mock.calls.filter(([asked]) => asked.base === 'SHOP');
      expect(lookups, 'forty instruments asked twice each is eighty requests a rebalance does not need').toHaveLength(
        1
      );
    });

    it('refuses a list entry that does not name its instrument', () => {
      const advised: StrategyAdvice = [
        // @ts-expect-error A list is about several instruments, so falling back to the session's own would be a guess.
        {amount: '1', amountIn: 'base', side: OrderSide.SELL, type: OrderType.MARKET},
      ];

      expect(advised).toHaveLength(1);
    });

    it('keeps an order on another instrument out of the state of its own pair', async () => {
      strategy.onCandle.mockResolvedValueOnce([
        {amount: '100', amountIn: 'counter', pair: other, side: OrderSide.BUY, type: OrderType.MARKET},
      ]);

      await session.start();
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(exchange.placeMarketOrder).toHaveBeenCalledTimes(1));
      exchange.emit('candle-topic-1', sampleCandle);
      await vi.waitFor(() => expect(strategy.onCandle).toHaveBeenCalledTimes(2));

      expect(
        strategy.onCandle.mock.calls[1]?.[1].hasOutstandingBuy,
        'a buy of another instrument would otherwise stop this pair adopting a position it holds'
      ).toBe(false);
    });
  });
});
