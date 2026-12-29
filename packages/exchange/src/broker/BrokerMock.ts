import type Big from 'big.js';
import {
  Broker,
  chargedAs,
  type Candle,
  type ClientOrderState,
  type FeeRate,
  type LimitOrderOptions,
  type MarketOrderOptions,
  type OrderOptions,
  type OrderType,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type StopLimitOrderOptions,
  type StopOrderOptions,
  type TradingRules,
} from './Broker.js';
import {slippageOf, type BrokerMockSlippageConfig} from './brokerMockSlippage.js';
import type {MarketDataSource} from './MarketDataSource.js';
import type {MockCosts} from './matchMockOrder.js';
import {MockBalances, type ExchangeMockBalance} from './MockBalances.js';
import {MockMarket} from './MockMarket.js';
import {MockOrderBook} from './MockOrderBook.js';
import {assertSimulated, mockOrderTerms} from './mockOrderTerms.js';
import {MockTopics} from './MockTopics.js';
import type {TradingPair} from './TradingPair.js';

export type {BrokerMockSlippageConfig, ExchangeMockBalance};

export abstract class BrokerMock extends Broker {
  readonly #balances: MockBalances;
  readonly #costs: MockCosts;
  readonly #market: MockMarket;
  readonly #orders: MockOrderBook;
  readonly #topics = new MockTopics(this);
  /** Cached fee rates to avoid async in hot path */
  #cachedFeeRates: FeeRate | undefined;

  constructor(config: {
    balances: Map<string, ExchangeMockBalance>;
    /** Real candle history for {@link getRecentCandles}, e.g. a strategy's warm-up. Without it there is none. */
    marketData?: Pick<MarketDataSource, 'getCandles'> | undefined;
    slippage?: BrokerMockSlippageConfig | undefined;
  }) {
    super('BrokerMock');
    this.#balances = new MockBalances(config.balances);
    this.#orders = new MockOrderBook(this.#balances);
    this.#market = new MockMarket(config.marketData);
    this.#costs = {...slippageOf(config.slippage), feeRateOf: orderType => this.#feeRateOf(orderType)};
  }

  /**
   * The `count` candles that closed before the mock's current time (see {@link getTime}), fetched
   * from the configured market data. At the start of a backtest that is the history before its
   * first candle, so a strategy can warm up without seeing the candles it is tested on.
   */
  async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    return this.#market.recentCandles(pair, count, intervalInMillis);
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
    this.#market.see(candle);
    const newFills = this.#orders.match(candle, this.#costs);
    this.#topics.publish(newFills, candle);
    return newFills;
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
    const terms = mockOrderTerms(pair, options, rules, this.#market.lastClose(pair), this.#costs.feeRateOf);
    return this.#orders.add(pair, options, terms);
  }

  override get supportsClientOrderIds(): boolean {
    return true;
  }

  override async findOrderByClientId(pair: TradingPair, clientOrderId: string): Promise<ClientOrderState | undefined> {
    return this.#orders.findByClientId(pair, clientOrderId);
  }

  /** Stop orders are simulated; stop-limit orders are not, see {@link placeOrder}. */
  override get supportsStopLimitOrders(): boolean {
    return false;
  }

  setCachedFeeRates(rates: FeeRate) {
    this.#cachedFeeRates = rates;
  }

  #feeRateOf(orderType: OrderType): Big {
    if (!this.#cachedFeeRates) {
      throw new Error('Fee rates not cached. Call setCachedFeeRates() before processing candles.');
    }
    return this.#cachedFeeRates[chargedAs(orderType)];
  }

  async listBalances() {
    return this.#balances.list();
  }

  async getFills(pair: TradingPair) {
    return this.#orders.fillsOf(pair);
  }

  async getFillByOrderId(_pair: TradingPair, orderId: string) {
    return this.#orders.fillOf(orderId);
  }

  async cancelOrderById(_pair: TradingPair, orderId: string) {
    this.#orders.cancel(orderId);
  }

  async cancelOpenOrders(pair: TradingPair) {
    const canceledIds = this.#orders.openOrdersOf(pair).map(order => order.id);
    await Promise.all(canceledIds.map(orderId => this.cancelOrderById(pair, orderId)));
    return canceledIds;
  }

  async getLatestCandle(_pair: TradingPair, _intervalInMillis: number) {
    return this.#market.latestCandle;
  }

  /**
   * Sets the clock for the time before the first candle is processed, e.g. to the start of a
   * backtest window, so a strategy warming up at that point is not handed the real current time.
   */
  setStartTime(timeInISO: string) {
    this.#market.startTime = timeInISO;
  }

  async getTime() {
    return this.#market.time;
  }

  async getOpenOrders(pair: TradingPair) {
    return this.#orders.openOrdersOf(pair);
  }

  /**
   * Subscribe to simulated order fill updates. Fills produced by {@link processCandle}
   * are emitted as {@link Fill} objects via EventEmitter using the returned topicId as
   * the event name, matching a real broker's WebSocket fill stream.
   *
   * @returns The generated topicId (UUID) for this subscription
   */
  async watchOrders() {
    return this.#topics.watchOrders();
  }

  /** Subscribes to the candles {@link processCandle} is given for the instrument, under the returned topic. */
  async watchCandles(pair: TradingPair): Promise<string> {
    return this.#topics.watchCandles(pair.asString('/'));
  }

  unwatchCandles(topicId: string) {
    this.#topics.unwatch(topicId);
  }

  unwatchOrders(topicId: string) {
    this.#topics.unwatch(topicId);
  }

  disconnect() {
    this.#topics.disconnect();
  }

  getPendingOrders() {
    return [...this.#orders.pending];
  }
}
