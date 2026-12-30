import assert from 'node:assert';
import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {
  Broker,
  chargedAs,
  type Candle,
  type ClientOrderState,
  type FeeRate,
  type Fill,
  type LimitOrderOptions,
  type MarketOrderOptions,
  type OrderOptions,
  OrderType,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type StopLimitOrderOptions,
  type StopOrderOptions,
  type PendingOrder,
  type TradingRules,
} from './Broker.js';
import {getCandlesUntil, type MarketDataSource} from './MarketDataSource.js';
import type {TradingPair} from './TradingPair.js';
import {MockBalances, type ExchangeMockBalance} from './MockBalances.js';
import {matchMockOrder, type MockCosts} from './matchMockOrder.js';
import {assertSimulated, mockOrderTerms} from './mockOrderTerms.js';
import {toPendingMockOrder} from './toPendingMockOrder.js';

export type {ExchangeMockBalance};

export interface BrokerMockSlippageConfig {
  /** Fraction of the fill price lost to slippage: "0.01" is 1%. Applied against market fills only. */
  rate?: Big;
  /** Keep slipped fills inside the candle's traded range (default `true`). */
  clamp?: boolean;
}

export abstract class BrokerMock extends Broker {
  readonly #balances: MockBalances;
  readonly #pendingOrders: PendingOrder[] = [];
  /**
   * Exact amount put on hold per order, so cancels and fills release precisely what was
   * held — reconstructing the hold from order fields drifts once prices improve on fill.
   */
  readonly #orderHolds = new Map<string, {amount: Big; currency: string; rules: TradingRules}>();
  readonly #fills: Fill[] = [];
  #currentCandle: Candle | undefined;
  /** The newest close of each instrument, by `pair.asString('/')`, which prices its orders. */
  readonly #lastCloses = new Map<string, Big>();
  #startTime: string | undefined;
  readonly #marketData: Pick<MarketDataSource, 'getCandles'> | undefined;
  #nextOrderId = 1;
  readonly #orderTopics = new Set<string>();
  /** The instrument each {@link watchCandles} subscription listens to, by its topic. */
  readonly #candleTopics = new Map<string, string>();
  readonly #costs: MockCosts;

  constructor(config: {
    balances: Map<string, ExchangeMockBalance>;
    /** Real candle history for {@link getRecentCandles}, e.g. a strategy's warm-up. Without it there is none. */
    marketData?: Pick<MarketDataSource, 'getCandles'> | undefined;
    slippage?: BrokerMockSlippageConfig | undefined;
  }) {
    super('BrokerMock');
    this.#balances = new MockBalances(config.balances);
    this.#marketData = config.marketData;
    const slippageRate = config.slippage?.rate ?? new Big(0);
    assert.ok(
      slippageRate.gte(0) && slippageRate.lt(1),
      `Slippage rate "${slippageRate.toFixed()}" must be within [0, 1)`
    );
    this.#costs = {
      clampSlippage: config.slippage?.clamp ?? true,
      feeRateOf: orderType => this.#getFeeRateSync(orderType),
      slippageRate,
    };
  }

  /**
   * The `count` candles that closed before the mock's current time (see {@link getTime}), fetched
   * from the configured market data. At the start of a backtest that is the history before its
   * first candle, so a strategy can warm up without seeing the candles it is tested on.
   */
  async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    if (!this.#marketData) {
      return [];
    }
    const nowInMillis = Date.parse(await this.getTime());
    return getCandlesUntil(this.#marketData, pair, count, intervalInMillis, nowInMillis - intervalInMillis);
  }

  abstract override getFeeRates(pair: TradingPair): Promise<FeeRate>;
  abstract override getTradingRules(pair: TradingPair): Promise<TradingRules>;
  abstract override getName(): string;
  abstract override getSmallestInterval(): number;
  /**
   * Matches pending orders against the given candle's price range and returns new fills.
   * Orders placed on candle N are not matched until candle N+1 (realistic 1-candle delay).
   * Only orders on the candle's own instrument are matched: another instrument's price says nothing
   * about whether they traded. A caller replaying a feed that names instruments differently from the
   * broker labels each candle with the traded pair first, as `BacktestExecutor` does.
   *
   * After the fills, the candle itself goes to the {@link watchCandles} subscribers of its instrument,
   * as a real broker's candle stream would deliver it.
   */
  processCandle(candle: Candle) {
    this.#currentCandle = candle;
    this.#lastCloses.set(`${candle.base}/${candle.counter}`, new Big(candle.close));
    const newFills: Fill[] = [];
    const remaining: PendingOrder[] = [];

    for (const order of this.#pendingOrders) {
      const sameInstrument = order.pair.base === candle.base && order.pair.counter === candle.counter;
      const hold = this.#holdOf(order.id);
      const cash = this.#balances.available(candle.counter).plus(hold.amount);
      const fill = sameInstrument ? matchMockOrder(order, candle, this.#costs, {cash, rules: hold.rules}) : null;
      if (fill) {
        this.#balances.settle(fill, hold.amount);
        this.#orderHolds.delete(order.id);
        this.#fills.push(fill);
        newFills.push(fill);
      } else if (sameInstrument && order.type === OrderType.MARKET) {
        // A market order has no price to wait for, so one the account cannot pay for is off the book.
        this.#releaseHold(order.id);
      } else {
        remaining.push(order);
      }
    }

    this.#pendingOrders.length = 0;
    this.#pendingOrders.push(...remaining);

    // Notify `watchOrders()` subscribers, mirroring a real broker's WebSocket fill stream.
    for (const fill of newFills) {
      for (const topicId of this.#orderTopics) {
        this.emit(topicId, fill);
      }
    }
    for (const [topicId, instrument] of this.#candleTopics) {
      if (instrument === `${candle.base}/${candle.counter}`) {
        this.emit(topicId, candle);
      }
    }

    return newFills;
  }

  #holdOf(orderId: string) {
    const hold = this.#orderHolds.get(orderId);
    assert.ok(hold, `No hold recorded for order "${orderId}"`);
    return hold;
  }

  /** Gives back exactly what an order that will not fill had put on hold. */
  #releaseHold(orderId: string) {
    const hold = this.#holdOf(orderId);
    this.#balances.refund(hold.currency, hold.amount);
    this.#orderHolds.delete(orderId);
  }

  protected override async placeOrder(pair: TradingPair, options: LimitOrderOptions): Promise<PendingLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: MarketOrderOptions): Promise<PendingMarketOrder>;
  protected override async placeOrder(pair: TradingPair, options: StopOrderOptions): Promise<PendingStopOrder>;
  protected override async placeOrder(
    pair: TradingPair,
    options: StopLimitOrderOptions
  ): Promise<PendingStopLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    assertSimulated(options);

    const rules = await this.getTradingRules(pair);
    const terms = mockOrderTerms(pair, options, rules, this.#lastCloses.get(pair.asString('/')), this.#costs.feeRateOf);
    // A venue refuses a second order under an id it has already seen, filled or not.
    if (options.clientOrderId !== undefined) {
      assert.ok(
        !this.#clientOrderIds.has(options.clientOrderId),
        `Client order id "${options.clientOrderId}" is taken`
      );
    }
    const orderId = String(this.#nextOrderId++);

    // Validate balance and put amount on hold
    this.#balances.hold(terms.hold.currency, terms.hold.amount);
    this.#orderHolds.set(orderId, {...terms.hold, rules});
    // Taken only once the order exists: an order the venue refused never held the id.
    if (options.clientOrderId !== undefined) {
      this.#clientOrderIds.set(options.clientOrderId, {id: orderId, pair});
    }

    const pending = toPendingMockOrder(orderId, pair, options, terms);
    this.#pendingOrders.push(pending);
    return pending;
  }

  override get supportsClientOrderIds(): boolean {
    return true;
  }

  /** The order placed under every client order id, which a venue never accepts twice. */
  readonly #clientOrderIds = new Map<string, {id: string; pair: TradingPair}>();

  override async findOrderByClientId(pair: TradingPair, clientOrderId: string): Promise<ClientOrderState | undefined> {
    const placed = this.#clientOrderIds.get(clientOrderId);
    if (placed === undefined) {
      return undefined;
    }
    assert.ok(
      placed.pair.asString('/') === pair.asString('/'),
      `Client order id "${clientOrderId}" belongs to an order for ${placed.pair.asString('/')}, not ${pair.asString('/')}.`
    );
    const orderId = placed.id;
    const filledSize = this.#fills
      .filter(fill => fill.order_id === orderId)
      .reduce((sum, fill) => sum.plus(fill.size), new Big(0))
      .toFixed();
    const open = this.#pendingOrders.find(order => order.id === orderId);
    return open ? {filledSize, kind: 'open', order: open} : {filledSize, kind: 'closed', orderId};
  }

  /** Stop orders are simulated; stop-limit orders are not, see {@link placeOrder}. */
  override get supportsStopLimitOrders(): boolean {
    return false;
  }

  /** Cached fee rates to avoid async in hot path */
  #cachedFeeRates: FeeRate | undefined;

  setCachedFeeRates(rates: FeeRate) {
    this.#cachedFeeRates = rates;
  }

  #getFeeRateSync(orderType: OrderType) {
    if (!this.#cachedFeeRates) {
      throw new Error('Fee rates not cached. Call setCachedFeeRates() before processing candles.');
    }
    return this.#cachedFeeRates[chargedAs(orderType)];
  }

  async listBalances() {
    return this.#balances.list();
  }

  async getFills(pair: TradingPair) {
    return this.#fills
      .filter(f => f.pair.base === pair.base && f.pair.counter === pair.counter)
      .slice()
      .reverse();
  }

  async getFillByOrderId(_pair: TradingPair, orderId: string) {
    return this.#fills.find(f => f.order_id === orderId);
  }

  async cancelOrderById(_pair: TradingPair, orderId: string) {
    const index = this.#pendingOrders.findIndex(o => o.id === orderId);
    if (index === -1) {
      throw new Error(`Order ${orderId} not found`);
    }

    this.#pendingOrders.splice(index, 1);
    this.#releaseHold(orderId);
  }

  async cancelOpenOrders(pair: TradingPair) {
    const toCancel = this.#pendingOrders.filter(o => o.pair.base === pair.base && o.pair.counter === pair.counter);
    const canceledIds: string[] = [];
    for (const order of toCancel) {
      await this.cancelOrderById(pair, order.id);
      canceledIds.push(order.id);
    }
    return canceledIds;
  }

  async getLatestCandle(_pair: TradingPair, _intervalInMillis: number) {
    if (!this.#currentCandle) {
      throw new Error('No candle has been processed yet');
    }
    return this.#currentCandle;
  }

  /**
   * Sets the clock for the time before the first candle is processed, e.g. to the start of a
   * backtest window, so a strategy warming up at that point is not handed the real current time.
   */
  setStartTime(timeInISO: string) {
    this.#startTime = timeInISO;
  }

  async getTime() {
    return this.#currentCandle?.openTimeInISO ?? this.#startTime ?? new Date().toISOString();
  }

  async getOpenOrders(pair: TradingPair) {
    return this.#pendingOrders.filter(o => o.pair.base === pair.base && o.pair.counter === pair.counter);
  }

  /**
   * Subscribe to simulated order fill updates. Fills produced by {@link processCandle}
   * are emitted as {@link Fill} objects via EventEmitter using the returned topicId as
   * the event name, matching a real broker's WebSocket fill stream.
   *
   * @returns The generated topicId (UUID) for this subscription
   */
  async watchOrders() {
    const topicId = randomUUID();
    this.#orderTopics.add(topicId);
    return topicId;
  }

  /** Subscribes to the candles {@link processCandle} is given for the instrument, under the returned topic. */
  async watchCandles(pair: TradingPair): Promise<string> {
    const topicId = randomUUID();
    this.#candleTopics.set(topicId, pair.asString('/'));
    return topicId;
  }

  unwatchCandles(topicId: string) {
    this.removeAllListeners(topicId);
    this.#candleTopics.delete(topicId);
  }

  unwatchOrders(topicId: string) {
    this.removeAllListeners(topicId);
    this.#orderTopics.delete(topicId);
  }

  disconnect() {
    for (const topicId of [...this.#orderTopics, ...this.#candleTopics.keys()]) {
      this.removeAllListeners(topicId);
    }
    this.#orderTopics.clear();
    this.#candleTopics.clear();
  }

  getPendingOrders() {
    return [...this.#pendingOrders];
  }
}
