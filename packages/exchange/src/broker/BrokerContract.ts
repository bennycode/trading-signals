import {EventEmitter} from 'node:events';
import type {TradingPair} from './TradingPair.js';
import type {Balance, FeeRate, Fill, Holding, TradingRules} from './brokerTypes.js';
import type {
  ClientOrderState,
  LimitOrderOptions,
  MarketOrderOptions,
  OrderOptions,
  PendingLimitOrder,
  PendingMarketOrder,
  PendingOrder,
  PendingStopLimitOrder,
  PendingStopOrder,
  StopLimitOrderOptions,
  StopOrderOptions,
} from './orderTypes.js';

/** What a venue has to answer, and what it says it cannot do. {@link Broker} builds the rest on top. */
export abstract class BrokerContract extends EventEmitter {
  loggerName: string;

  constructor(loggerName: string) {
    super();
    this.loggerName = loggerName;
  }

  /**
   * Lists all positions on your account.
   *
   * Example:
   * [{ available: '548.20', currency: 'EUR', hold: '0.00000000' }]
   */
  abstract listBalances(): Promise<Balance[]>;

  /** Lists held instruments with their cost and current worth. Cash is not among them. */
  async listHoldings(): Promise<Holding[]> {
    throw new Error(`${this.getName()} does not report what its positions are worth.`);
  }

  /**
   * Cancel pending orders.
   *
   * @param pair - Trading pair
   * @returns The IDs of all canceled orders
   */
  abstract cancelOpenOrders(pair: TradingPair): Promise<string[]>;

  abstract cancelOrderById(pair: TradingPair, orderId: string): Promise<void>;

  /**
   * Get all open (unfilled) orders for a pair.
   */
  abstract getOpenOrders(pair: TradingPair): Promise<PendingOrder[]>;

  /** Lists the open orders of every instrument, so each names its own pair. */
  async listOpenOrders(): Promise<PendingOrder[]> {
    throw new Error(`${this.getName()} does not list open orders across instruments.`);
  }

  /**
   * Get all fills. Most recent being the first item in the returned array.
   *
   * @param pair - Trading pair
   */
  abstract getFills(pair: TradingPair): Promise<Fill[]>;

  /**
   * Returns a filled order (merged when an order got split into several fills) and `undefined` if the order is not yet
   * filled.
   *
   * @param pair - Trading pair
   * @param orderId - Order ID to look up
   */
  abstract getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined>;

  /**
   * Subscribe to real-time order fill updates via WebSocket.
   * Emits Fill objects via EventEmitter with the returned topicId as the event name.
   *
   * @returns The generated topicId (UUID) for this subscription
   */
  abstract watchOrders(): Promise<string>;

  /**
   * Unsubscribe from real-time order fill updates.
   *
   * @param topicId - The subscription identifier to unsubscribe
   */
  abstract unwatchOrders(topicId: string): void;

  abstract getTradingRules(pair: TradingPair): Promise<TradingRules>;

  /**
   * Returns the trading fees for a specific pair/symbol.
   *
   * @see https://www.investopedia.com/articles/active-trading/042414/what-makertaker-fees-mean-you.asp
   */
  abstract getFeeRates(pair: TradingPair): Promise<FeeRate>;

  /**
   * Get the exchange's time in ISO 8601 format. The timezone is always zero UTC offset, as denoted by the suffix "Z",
   * i.e. "2020-09-11T14:04:33.769Z".
   */
  abstract getTime(): Promise<string>;

  /**
   * Proves the configured credentials are authorized by issuing an authenticated network request,
   * so bad keys surface immediately instead of at the first real trade. The default probe is
   * {@link getTime}. Subclasses whose `getTime()` never leaves the process (brokers without a
   * server-time endpoint) MUST override this with a genuinely authenticated call.
   */
  async verifyCredentials(): Promise<void> {
    await this.getTime();
  }

  /**
   * Generic function to place an order.
   * @protected Please use `placeLimitOrder` or `placeMarketOrder`.
   */
  protected abstract placeOrder(pair: TradingPair, options: LimitOrderOptions): Promise<PendingLimitOrder>;
  protected abstract placeOrder(pair: TradingPair, options: MarketOrderOptions): Promise<PendingMarketOrder>;
  protected abstract placeOrder(pair: TradingPair, options: StopOrderOptions): Promise<PendingStopOrder>;
  protected abstract placeOrder(pair: TradingPair, options: StopLimitOrderOptions): Promise<PendingStopLimitOrder>;
  protected abstract placeOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder>;

  /** Whether an order can carry a caller-chosen {@link OrderBase.clientOrderId} on this broker. */
  get supportsClientOrderIds(): boolean {
    return false;
  }

  /**
   * The order placed under a client order id, open or finished, or `undefined` when the venue has no
   * order under it. Reconciles a placement whose answer was lost: a timeout says nothing about
   * whether the order landed.
   *
   * `undefined` is not proof the order never arrived, since a venue can still be processing it. What
   * makes the retry safe is sending it under the same id, which the venue refuses to accept twice;
   * a new id after `undefined` can place the order twice. An id found on another instrument throws.
   */
  async findOrderByClientId(_pair: TradingPair, clientOrderId: string): Promise<ClientOrderState | undefined> {
    throw new Error(`${this.getName()} does not keep client order ids, so "${clientOrderId}" cannot be looked up.`);
  }

  /** The longest client order id the venue accepts. */
  protected get clientOrderIdMaxLength(): number {
    return Number.POSITIVE_INFINITY;
  }

  /**
   * The pair as strategies name it: the symbol the market knows the instrument by, in the currency it
   * trades in. A broker whose own names differ (e.g. `FB_US_EQ` for `META`) accepts either and
   * translates this way, so a pair saved under the broker's name can be renamed once.
   */
  async toSymbolPair(pair: TradingPair): Promise<TradingPair> {
    return pair;
  }

  /**
   * Whether {@link Broker.placeStopOrder} can place the protective exit of a long position, which is a sell
   * stop, on this broker. It is asked before an entry order rather than after it, because the outcome
   * to avoid is a filled position whose protective exit then turns out to be unplaceable.
   */
  get supportsStopOrders(): boolean {
    return true;
  }

  /** Whether {@link Broker.placeStopLimitOrder} reaches the venue. A venue with stops has both unless it says otherwise. */
  get supportsStopLimitOrders(): boolean {
    return this.supportsStopOrders;
  }

  /**
   * The currency in which broker fees are debited. Defaults to `pair.counter`; brokers
   * with cross-currency accounts (e.g. a EUR account trading USD instruments)
   * override this to return the account currency.
   */
  protected async getFeeAsset(pair: TradingPair) {
    return pair.counter;
  }

  /**
   * Disconnects the client from any pending connection with the exchange (mostly open WebSockets).
   */
  abstract disconnect(): void;

  /**
   * Returns an identifiable name for the exchange.
   */
  abstract getName(): string;

  /**
   * Get the smallest supported candle interval in milliseconds.
   */
  abstract getSmallestInterval(): number;
}
