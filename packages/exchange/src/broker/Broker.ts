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

export {CandleBaseSchema, CandleSchema} from '../schemas.js';
export {OrderPosition, OrderSide, OrderType} from './orderEnums.js';
export type {Candle, CandleBase} from '../schemas.js';

interface OrderBase {
  /**
   * An id the caller chooses, which the venue keeps with the order and refuses a second order for.
   * A placement retried after a timeout therefore cannot open a second order, and an order placed
   * before a restart can be recognised by it. Only on a broker whose `supportsClientOrderIds` says so.
   */
  clientOrderId?: string;
  side: OrderSide;
  size: string;
  type: OrderType;
}

/**
 * Which published rate an order is billed at. A trigger is not a fee tier: once it fires, a stop
 * pays what a market order pays and a stop-limit what a limit order pays, so brokers publish the
 * two rates they already have rather than four, two of them copies.
 */
export function chargedAs(orderType: OrderType): 'LIMIT' | 'MARKET' {
  return orderType === OrderType.LIMIT || orderType === OrderType.STOP_LIMIT ? OrderType.LIMIT : OrderType.MARKET;
}

export interface CandleImportRequest {
  /** Candle size in milliseconds, i.e. 60000 for 1 minute */
  intervalInMillis: number;
  /** Opening time of first candle (start) in ISO 8601 UTC timezone: '2021-01-15T01:00:00.000Z' */
  startTimeFirstCandle: string;
  /** Opening time of last candle (stop) in ISO 8601 UTC timezone: '2021-01-15T01:59:00.000Z' */
  startTimeLastCandle: string;
}

/**
 * A fee rate of "1" means 100%, "0.1" is 10%, "0.01" is 1%, ...
 *
 * @see https://www.investopedia.com/articles/active-trading/042414/what-makertaker-fees-mean-you.asp
 */
export interface FeeRate {
  /** The maker commission: When you put in a limit order on an exchange that doesn't fill immediately, it adds to the available orders for that stock. To attract more traders, the exchange may offer a lower fee when adding to the order book. */
  LIMIT: Big;
  /** The taker commission: Market orders are usually filled immediately, but they reduce available liquidity on an order book, which isn't good for exchanges. To prevent this, exchanges usually have higher taker fees than maker fees. */
  MARKET: Big;
  /**
   * Per-leg rate charged when the account currency differs from `pair.counter` and the
   * broker auto-converts. Undefined / zero when no conversion happens.
   */
  CURRENCY_CONVERSION_FEE?: Big;
}

/**
 * The order {@link Broker.estimateFee} is being asked to price, for the brokers that cannot answer
 * from a notional alone.
 *
 * A broker charging a percentage needs nothing but the notional. One charging per unit, or with a
 * per-order minimum, has to know how many units — and recovering a unit count from a notional
 * means assuming a price, which puts a guess underneath the estimate. So a caller that already
 * knows the real numbers passes them, and both fields are optional because callers that only hold
 * a notional still get the percentage answer.
 */
export interface FeeEstimateOrder {
  price?: Big | undefined;
  size?: Big | undefined;
}

export interface Fill {
  /** Date in ISO 8601 format */
  created_at: string;
  /** Total fee in fee asset */
  fee: string;
  feeAsset: string;
  order_id: string;
  pair: TradingPair;
  position: OrderPosition;
  price: string;
  side: OrderSide;
  /** Total order size in base currency */
  size: string;
  /** The type of the order that filled, where the broker says: a stop that fired, say, rather than a sale by hand. */
  orderType?: OrderType | undefined;
  /** What the fill realised on the position, in the account's currency, where the broker reports it. */
  realised?: RealisedProfitLoss | undefined;
}

export type RealisedProfitLoss = {
  /** Gain, or loss when negative, e.g. "-412.30". */
  amount: string;
  /** What the shares sold had cost, so the gain reads as a percentage; absent where unknown. */
  costBasis?: string | undefined;
  currency: string;
};

/**
 * Base-asset quantity a fill delivered, which is less than `fill.size` when the venue takes its
 * commission out of the asset it credits, as some do on a crypto BUY. `fill.size` stays the
 * executed quantity because `size × price` is the cost basis.
 */
export function getFilledBaseAmount(fill: Fill): Big {
  const size = new Big(fill.size);

  if (fill.side === OrderSide.BUY && fill.feeAsset === fill.pair.base) {
    return size.minus(fill.fee);
  }

  return size;
}

export interface ExchangePendingOrderBase {
  /** The id the order was placed with, where the venue keeps one. */
  clientOrderId?: string;
  id: string;
  pair: TradingPair;
  side: OrderSide;
  size: string;
  type: OrderType;
}

export interface PendingLimitOrder extends ExchangePendingOrderBase {
  price: string;
  type: 'LIMIT';
}

export interface PendingMarketOrder extends ExchangePendingOrderBase {
  /** Market orders don't have a price. */
  type: 'MARKET';
  /** When `true`, `size` is a counter-currency (notional) amount, not a base quantity. */
  sizeInCounter?: boolean;
}

/**
 * Example: SHOP/USD
 * - Buy: "sizeInCounter": true with "size": 200 means "I want to buy as much as I can for a total amount of 200 USD (notional)
 * - Sell: "sizeInCounter": true with "size": 200 means "I want to sell as much as possible, so I get 200 USD (notional)
 * - Sell: "sizeInCounter": false with "size": 200 means "I want to sell 200 stocks for whatever is the current price (quantitative)
 * - Buy: "sizeInCounter": false with "size": 200 means "I want to buy 200 stocks for whatever is the current price on the exchange (quantitative)
 */
export interface MarketOrderOptions extends OrderBase {
  sizeInCounter: boolean;

  type: 'MARKET';
}

export interface LimitOrderOptions extends OrderBase {
  price: string;

  sizeInCounter: false;
  type: 'LIMIT';
}

/**
 * A resting order that becomes live once the market trades through `stopPrice`. On a long position
 * it is the protective exit, so the trigger sits below the market and the order sells into the
 * decline it is there to escape.
 */
export interface StopOrderOptions extends OrderBase {
  sizeInCounter: false;
  /** Price that activates the order, not the price it fills at. */
  stopPrice: string;
  type: 'STOP';
}

export interface StopLimitOrderOptions extends OrderBase {
  /** Worst price the triggered order may fill at. */
  price: string;
  sizeInCounter: false;
  /** Price that activates the order. */
  stopPrice: string;
  type: 'STOP_LIMIT';
}

export type OrderOptions = MarketOrderOptions | LimitOrderOptions | StopOrderOptions | StopLimitOrderOptions;

export interface PendingStopOrder extends ExchangePendingOrderBase {
  stopPrice: string;
  type: 'STOP';
}

export interface PendingStopLimitOrder extends ExchangePendingOrderBase {
  price: string;
  stopPrice: string;
  type: 'STOP_LIMIT';
}

export type PendingOrder = PendingLimitOrder | PendingMarketOrder | PendingStopOrder | PendingStopLimitOrder;

/**
 * What became of an order placed under a client order id: still working or finished, and how much of
 * it has filled either way, since an order can fill in parts. A finished order that filled nothing
 * was cancelled, expired or refused.
 */
export type ClientOrderState = {filledSize: string} & (
  | {kind: 'open'; order: PendingOrder}
  /** `orderId` is the broker's id of the finished order, which is what its fills name. */
  | {kind: 'closed'; orderId: string}
);

export interface Balance {
  /** How much of the position is available */
  available: string;
  /** Asset/Symbol, Examples: "BTC", "EUR" or "TSLA" */
  currency: string;
  /** How much of the position is in transit (i.e. part of an order that has to be filled) */
  hold: string;
  /** Is it a long or short position? */
  position: OrderPosition;
  /** What one unit trades at now, in the currency the instrument is quoted in, where the broker says so. */
  price?: {amount: string; currency: string} | undefined;
}

/** A held instrument and what it is worth, which {@link Balance} leaves out. */
export interface Holding {
  /** What the position cost, in {@link currency}. Negative for a short, like {@link value}. */
  costBasis?: string | undefined;
  /** Currency of the amounts: the account's own where the broker converts them, else the instrument's. */
  currency: string;
  position: OrderPosition;
  size: string;
  symbol: string;
  /** What the position is worth now; less {@link costBasis} it is the unrealized profit. */
  value?: string | undefined;
}

export interface ExchangeAvailableBalance {
  base: Big;
  counter: Big;
}

export interface TradingRules {
  /** Steps in which the quantity can be incremented */
  base_increment: string;
  /** Maximum quantity that can be bought */
  base_max_size: string;
  /** Minimum quantity that can be bought */
  base_min_size: string;
  /** Steps in which the price can be incremented */
  counter_increment: string;
  /** Minimum total price */
  counter_min_size: string;
  pair: TradingPair;
}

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
