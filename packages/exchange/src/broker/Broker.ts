import Big from 'big.js';
import {EventEmitter} from 'node:events';
import {AmbiguousOrderError} from './AmbiguousOrderError.js';
import {OrderPosition, OrderSide, OrderType} from './orderEnums.js';
import type {TradingPair} from './TradingPair.js';
import {
  resolveProfitableExitPrice,
  type ExitPriceEntry,
  type ExitPriceOptions,
  type ProfitableExitPrice,
} from './profitableExitPrice.js';

import {
  chargedAs,
  type FeeRate,
  type FeeEstimateOrder,
  type Fill,
  type Balance,
  type Holding,
  type ExchangeAvailableBalance,
  type TradingRules,
} from './brokerTypes.js';
import type {
  PendingLimitOrder,
  PendingMarketOrder,
  MarketOrderOptions,
  LimitOrderOptions,
  StopOrderOptions,
  StopLimitOrderOptions,
  OrderOptions,
  PendingStopOrder,
  PendingStopLimitOrder,
  PendingOrder,
  ClientOrderState,
} from './orderTypes.js';
export * from './brokerTypes.js';
export * from './orderTypes.js';
export {CandleBaseSchema, CandleSchema} from '../schemas.js';
export {OrderPosition, OrderSide, OrderType} from './orderEnums.js';
export type {Candle, CandleBase} from '../schemas.js';

export abstract class Broker extends EventEmitter {
  loggerName: string;

  constructor(loggerName: string) {
    super();
    this.loggerName = loggerName;
  }

  /**
   * If there are no recently filled orders, this function can be used to assume if you have recently bought or sold an
   * asset by checking your account balance and current market price.
   *
   * @param baseBalance - Asset (i.e. "TSLA")
   * @param counterBalance - Balance that you used to buy the asset (i.e. "USD")
   * @param priceInCounter - Price of the asset
   */
  static toExchangeOrderSide(
    baseBalance: Big.BigSource,
    counterBalance: Big.BigSource,
    priceInCounter: Big.BigSource
  ): OrderSide {
    const currentBaseWorthInCounter = new Big(baseBalance).mul(priceInCounter);
    const currentCounterWorthInCounter = new Big(counterBalance);
    if (currentBaseWorthInCounter.gt(currentCounterWorthInCounter)) {
      return OrderSide.BUY;
    }
    return OrderSide.SELL;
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
   * Find the last filled order for a pair/symbol.
   */
  async getLatestFill(pair: TradingPair, side: OrderSide): Promise<Fill | undefined> {
    const fills = await this.getFills(pair);
    const fill = fills.find(fill => fill.side === side);

    if (fill) {
      return fill;
    }

    return undefined;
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
   * Returns the fee for a specific type of order.
   */
  async getFeeRate(pair: TradingPair, orderType: OrderType): Promise<Big> {
    const feeRate = await this.getFeeRates(pair);
    return feeRate[chargedAs(orderType)];
  }

  /**
   * Estimate the per-leg fee for a single order before placing it. Strategies use this to
   * decide whether an expected price move covers round-trip costs. The estimate combines
   * the order-type commission rate and (when applicable) the currency-conversion rate.
   *
   * `feeAsset` is the currency the fee will actually be debited in — typically the account
   * currency, which can differ from `pair.counter` on cross-currency accounts.
   *
   * Returns the *expected* fee. Actual realised fees come back on `Fill.fee` after the
   * order executes and may differ slightly (broker-side spreads, FX rate variation).
   *
   * {@link FeeEstimateOrder} is ignored here, because a rate times a notional is the whole answer
   * for a broker that charges one. Brokers that bill per unit override this and read it.
   */
  async estimateFee(
    pair: TradingPair,
    orderType: OrderType,
    notional: Big,
    _order?: FeeEstimateOrder
  ): Promise<{commission: Big; currencyConversion: Big; total: Big; feeAsset: string}> {
    const rates = await this.getFeeRates(pair);
    const commission = notional.times(rates[chargedAs(orderType)]);
    const conversionRate = rates.CURRENCY_CONVERSION_FEE;
    const currencyConversion = conversionRate ? notional.times(conversionRate) : new Big(0);
    return {
      commission,
      currencyConversion,
      feeAsset: await this.getFeeAsset(pair),
      total: commission.plus(currencyConversion),
    };
  }

  /**
   * The price at which closing a position finally clears a profit, once every cost is paid.
   *
   * @see {@link resolveProfitableExitPrice} for how the bound is solved and why it runs in
   * opposite directions for a long and a short.
   */
  async getProfitableExitPrice(
    pair: TradingPair,
    entry: ExitPriceEntry,
    options?: ExitPriceOptions
  ): Promise<ProfitableExitPrice> {
    return resolveProfitableExitPrice({
      broker: this,
      entry,
      feeAsset: await this.getFeeAsset(pair),
      options,
      pair,
    });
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
   * Returns the positions that your account is holding on the exchange.
   */
  async getAvailableBalances(pair: TradingPair): Promise<ExchangeAvailableBalance> {
    const balances = await this.listBalances();

    let baseBalance = balances.find(balance => balance.currency === pair.base);
    let counterBalance = balances.find(balance => balance.currency === pair.counter);

    if (!baseBalance) {
      baseBalance = {
        available: '0',
        currency: pair.base,
        hold: '0',
        position: OrderPosition.LONG,
      };
    }

    if (!counterBalance) {
      counterBalance = {
        available: '0',
        currency: pair.counter,
        hold: '0',
        position: OrderPosition.LONG,
      };
    }

    return {
      base: new Big(baseBalance.available),
      counter: new Big(counterBalance.available),
    };
  }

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

  /**
   * Places a LIMIT order.
   * @see https://www.investopedia.com/terms/l/limitorder.asp
   */
  async placeLimitOrder(
    pair: TradingPair,
    options: Omit<LimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingLimitOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      price: options.price,
      side: options.side,
      size: options.size,
      sizeInCounter: false,
      type: OrderType.LIMIT,
    });
  }

  /**
   * Places a MARKET order.
   * @see https://www.investopedia.com/terms/m/marketorder.asp
   */
  async placeMarketOrder(pair: TradingPair, options: Omit<MarketOrderOptions, 'type'>): Promise<PendingMarketOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      side: options.side,
      size: options.size,
      sizeInCounter: options.sizeInCounter,
      type: OrderType.MARKET,
    });
  }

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
   * Refuses a client id this broker would drop: an order its caller believes is protected against a
   * second placement must not be sent without that protection.
   */
  #clientOrderIdOf(options: {clientOrderId?: string}): {clientOrderId?: string} {
    if (options.clientOrderId === undefined) {
      return {};
    }
    if (!this.supportsClientOrderIds) {
      throw new Error(
        `${this.getName()} does not keep client order ids, so "${options.clientOrderId}" cannot be sent.`
      );
    }
    // An empty id is no id: a venue makes one up, and a retry would place a second order.
    if (options.clientOrderId === '') {
      throw new Error(`${this.getName()} cannot place an order under an empty client order id.`);
    }
    if (options.clientOrderId.length > this.clientOrderIdMaxLength) {
      throw new Error(
        `Client order id "${options.clientOrderId}" is longer than the ${this.clientOrderIdMaxLength} characters ${this.getName()} accepts.`
      );
    }
    return {clientOrderId: options.clientOrderId};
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
   * Whether {@link placeStopOrder} can place the protective exit of a long position, which is a sell
   * stop, on this broker. It is asked before an entry order rather than after it, because the outcome
   * to avoid is a filled position whose protective exit then turns out to be unplaceable.
   */
  get supportsStopOrders(): boolean {
    return true;
  }

  /** Whether {@link placeStopLimitOrder} reaches the venue. A venue with stops has both unless it says otherwise. */
  get supportsStopLimitOrders(): boolean {
    return this.supportsStopOrders;
  }

  /**
   * Places a STOP order: the protective exit of a position, which rests until the market reaches
   * `stopPrice` and then takes whatever price is available. It is filled in a fast decline, at an
   * unknown price — which is the point, since the alternative is holding the decline.
   *
   * @see https://www.investopedia.com/terms/s/stoporder.asp
   */
  async placeStopOrder(
    pair: TradingPair,
    options: Omit<StopOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      side: options.side,
      size: options.size,
      sizeInCounter: false,
      stopPrice: options.stopPrice,
      type: OrderType.STOP,
    });
  }

  /**
   * Places a STOP LIMIT order: like {@link placeStopOrder}, but the triggered order carries a
   * limit, so it cannot fill below `price`. A market that gaps through both prices leaves it
   * unfilled and the position unprotected, so it buys price certainty with execution risk.
   *
   * @see https://www.investopedia.com/terms/s/stop-limitorder.asp
   */
  async placeStopLimitOrder(
    pair: TradingPair,
    options: Omit<StopLimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopLimitOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      price: options.price,
      side: options.side,
      size: options.size,
      sizeInCounter: false,
      stopPrice: options.stopPrice,
      type: OrderType.STOP_LIMIT,
    });
  }

  /**
   * Re-places a resting protective stop at new prices, keeping the side and size of the order it
   * replaces so a move cannot quietly change what is protected. A venue that caps the decimals of a
   * size may accept a slightly smaller one, so the returned order reports the size actually resting.
   *
   * Cancel and re-place, restoring the original if the venue refuses the replacement. When the
   * answer is lost, the replacement might already be working and restoring would risk two stops.
   * A venue with an atomic replace should override this to avoid the gap in protection.
   */
  async replaceStopOrder(
    pair: TradingPair,
    resting: PendingStopLimitOrder | PendingStopOrder,
    prices: {price: string; stopPrice: string}
  ): Promise<PendingStopLimitOrder> {
    // Refused before the cancel, so an unsupported move leaves the resting stop exactly as it was.
    if (!this.supportsStopLimitOrders) {
      throw new Error(`${this.getName()} cannot place a stop-limit order, so it cannot move a stop to one.`);
    }
    await this.cancelOrderById(pair, resting.id);

    try {
      return await this.placeStopLimitOrder(pair, {
        price: prices.price,
        side: resting.side,
        size: resting.size,
        stopPrice: prices.stopPrice,
      });
    } catch (error) {
      if (error instanceof AmbiguousOrderError) {
        throw error;
      }
      const restored =
        resting.type === OrderType.STOP_LIMIT
          ? await this.placeStopLimitOrder(pair, {
              price: resting.price,
              side: resting.side,
              size: resting.size,
              stopPrice: resting.stopPrice,
            })
          : await this.placeStopOrder(pair, {
              side: resting.side,
              size: resting.size,
              stopPrice: resting.stopPrice,
            });

      /*
       * A venue that caps the decimals of a size can accept the restoration only at a smaller one,
       * which leaves part of the position uncovered. That belongs in the message, because the
       * caller learns of this outcome from the error and from nowhere else.
       */
      const coverage = restored.size === resting.size ? '' : ` It covers ${restored.size} rather than ${resting.size}.`;

      throw new Error(
        `Moving the "${pair.base}" stop from "${resting.stopPrice}" to "${prices.stopPrice}" failed, so the original was put back as order "${restored.id}".${coverage}`,
        {cause: error}
      );
    }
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
