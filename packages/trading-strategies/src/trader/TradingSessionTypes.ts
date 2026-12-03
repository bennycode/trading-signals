import type Big from 'big.js';
import type {BigSource} from 'big.js';
import type {EventEmitter} from 'node:events';
import type {
  BatchedCandle,
  Candle,
  Balance,
  ExchangeAvailableBalance,
  FeeRate,
  Fill,
  LimitOrderOptions,
  MarketDataSource,
  MarketOrderOptions,
  OneMinuteBatchedCandle,
  OrderSide,
  PendingLimitOrder,
  PendingMarketOrder,
  PendingOrder,
  PendingStopOrder,
  StopOrderOptions,
  TradingPair,
  TradingRules,
} from '@typedtrader/exchange';

export interface TradingSessionStrategy {
  init?(market: Pick<MarketDataSource, 'getRecentCandles'>, pair: TradingPair): Promise<void>;
  onCandle(candle: OneMinuteBatchedCandle, state: TradingSessionState): Promise<StrategyAdvice>;
  onFill?(fill: Fill, state: TradingSessionState): Promise<void>;
  /**
   * Set by the `TradingSession` when the strategy is attached. Strategies call it to
   * surface a user-facing message (re-emitted as a `'message'` event by the session,
   * which downstream consumers like `StrategyMonitor` forward to the user). Strategies
   * are responsible for not being chatty — every call reaches the user.
   */
  onMessage?: ((text: string) => void) | undefined;
}

/** Use as `amount` in an `OrderAdvice` to use the full available balance. */
export const AllAvailableAmount = 'ALL_AVAILABLE_AMOUNT' as const;
type AllAvailableAmount = typeof AllAvailableAmount;

type OrderAdviceBase = {
  /**
   * The instrument to trade, when it is not the session's own. A strategy that decides about a
   * whole universe at once emits orders across many of them, and the session resolves each one's
   * trading rules and fees from this rather than from the pair it was started on.
   */
  pair?: TradingPair;
  reason?: string;
};

type MarketBuyBaseAdvice = OrderAdviceBase & {
  type: 'MARKET';
  side: 'BUY';
  amountIn: 'base';
  /** Must be explicit — cannot derive base quantity from null without a price */
  amount: BigSource;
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

export type PairedOrderAdvice = OrderAdvice & {pair: TradingPair};

/**
 * What one candle produces. A list for a strategy that decides about several instruments at once,
 * which the session places in the order given: a rebalance that sells before it buys depends on it.
 *
 * Every entry of a list names its instrument. A strategy that returns a list is deciding about more
 * than one, and an entry that forgot its instrument would otherwise trade the session's pair
 * without anything to say so.
 */
export type StrategyAdvice = OrderAdvice | readonly PairedOrderAdvice[] | void;

export interface TradingSessionState {
  /**
   * Every balance the account holds, from the same read the pair's own balances come from.
   *
   * Here so a strategy that owns more than one instrument can see what it owns without reading the
   * broker itself. A second reader would be a second opinion about the position, and both would
   * act on it; the session reads once per candle so there is only ever one.
   */
  readonly balances: readonly Balance[];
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
  readonly lastOrderSide?: OrderSide | undefined;
  readonly tradingRules: TradingRules;
  readonly feeRates: FeeRate;
}

export interface TradingSessionBroker extends Pick<EventEmitter, 'on'> {
  cancelOpenOrders(pair: TradingPair): Promise<string[]>;
  getAvailableBalances(pair: TradingPair): Promise<ExchangeAvailableBalance>;
  getFeeRates(pair: TradingPair): Promise<FeeRate>;
  getFills(pair: TradingPair): Promise<Fill[]>;
  getOpenOrders(pair: TradingPair): Promise<PendingOrder[]>;
  getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]>;
  getTradingRules(pair: TradingPair): Promise<TradingRules>;
  /** Read for what an unfilled order is holding, which `getAvailableBalances` leaves out. */
  listBalances(): Promise<Balance[]>;
  placeLimitOrder(
    pair: TradingPair,
    options: Omit<LimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingLimitOrder>;
  placeMarketOrder(pair: TradingPair, options: Omit<MarketOrderOptions, 'type'>): Promise<PendingMarketOrder>;
  placeStopOrder(
    pair: TradingPair,
    options: Omit<StopOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopOrder>;
  unwatchCandles(topicId: string): void;
  unwatchOrders(topicId: string): void;
  watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string): Promise<string>;
  watchOrders(): Promise<string>;
}

export interface TradingSessionOptions {
  broker: TradingSessionBroker;
  pair: TradingPair;
  strategy: TradingSessionStrategy;
}

export type TradingSessionEventMap = {
  advice: [OrderAdvice];
  candle: [BatchedCandle];
  error: [Error];
  fill: [Fill];
  message: [string];
  order: [PendingOrder];
  orderFilled: [PendingOrder];
  started: [];
  stopped: [];
};
