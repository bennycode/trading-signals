import type Big from 'big.js';
import type {BigSource} from 'big.js';
import type {FeeRate, OrderSide, TradingRules} from '@typedtrader/exchange';

/** Use as `amount` in an `OrderAdvice` to use the full available balance. */
export const AllAvailableAmount = 'ALL_AVAILABLE_AMOUNT' as const;
type AllAvailableAmount = typeof AllAvailableAmount;

type OrderAdviceBase = {
  reason?: string;
};

type MarketBuyBaseAdvice = OrderAdviceBase & {
  type: 'MARKET';
  side: 'BUY';
  amountIn: 'base';
  /** Must be explicit — cannot derive base quantity from null without a price */
  amount: BigSource;
  /**
   * The price the buy is expected to fill near. The order names none, so this is only what the router
   * holds its cost back at from other strategies; without it the router cannot, and refuses the buy.
   */
  expectedPrice?: BigSource;
};

type MarketBuyCounterAdvice = OrderAdviceBase & {
  type: 'MARKET';
  side: 'BUY';
  amountIn: 'counter';
  amount: BigSource | AllAvailableAmount;
};

type MarketSellAdvice = OrderAdviceBase & {
  type: 'MARKET';
  side: 'SELL';
  amountIn: 'base' | 'counter';
  amount: BigSource | AllAvailableAmount;
};

export type MarketOrderAdvice = MarketBuyBaseAdvice | MarketBuyCounterAdvice | MarketSellAdvice;

export type LimitOrderAdvice = OrderAdviceBase & {
  type: 'LIMIT';
  side: OrderSide;
  amountIn: 'base';
  amount: BigSource | AllAvailableAmount;
  price: BigSource;
};

/**
 * The protective exit of a long position: rests on the book and sells once the market trades
 * through `stopPrice`. Sell-only because the session is long-only, and sized in base because what
 * it protects is a quantity held, not an amount of cash.
 */
export type StopOrderAdvice = OrderAdviceBase & {
  type: 'STOP';
  side: 'SELL';
  amountIn: 'base';
  amount: BigSource | AllAvailableAmount;
  stopPrice: BigSource;
};

export type OrderAdvice = MarketOrderAdvice | LimitOrderAdvice | StopOrderAdvice;

export interface TradingSessionState {
  readonly baseBalance: Big;
  /**
   * Base currency held by orders of ours that have not filled. A strategy reading its position off
   * the balance has to count it: while a limit sell rests on the exchange the position is not
   * available to trade, but it has not been sold either.
   */
  readonly baseBalanceOnHold: Big;
  readonly counterBalance: Big;
  /**
   * Whether a buy of ours is still on the book. A balance can show a purchase before its fill
   * notification arrives — Trading212 polls fills once a minute — and a strategy that adopted it
   * as a position found lying around would count the same purchase again when the fill lands.
   */
  readonly hasOutstandingBuy: boolean;
  /**
   * Whether a sell of ours is still on the book. A position can leave the balance before its fill
   * notification arrives, and reading that as "someone else closed it" loses the price it sold at
   * and can tear the session down before the fill is in.
   */
  readonly hasOutstandingSell: boolean;
  /** Base currency held short, which the long-only rules refuse to act on. See `sessionBalances`. */
  readonly shortBase: Big;
  readonly tradingRules: TradingRules;
  readonly feeRates: FeeRate;
}
