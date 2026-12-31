import Big from 'big.js';
import type {OrderPosition} from './orderEnums.js';
import {OrderSide, OrderType} from './orderEnums.js';
import type {TradingPair} from './TradingPair.js';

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
  /**
   * What a stop has to leave of a position it cannot sell completely, where the venue asks for that. A
   * position can carry more decimals than an order may, and a stop for all of it is then this much smaller.
   */
  base_min_rest?: string | undefined;
  /** Minimum quantity that can be bought */
  base_min_size: string;
  /** Steps in which the price can be incremented */
  counter_increment: string;
  /** Minimum total price */
  counter_min_size: string;
  pair: TradingPair;
}
