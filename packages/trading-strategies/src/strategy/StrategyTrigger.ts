import type {
  Account,
  AlpacaAPI,
  MarketOrderOptions,
  Order,
  Position,
  StopOrderOptions,
  TradingPair,
} from '@typedtrader/exchange';

/**
 * How the runtime wakes a strategy.
 *
 * A candle-driven strategy reacts to one instrument's price, which is what a pair's candle stream
 * carries. A portfolio strategy decides about a whole universe at once, so no single pair's candles
 * could drive it: it runs on a clock and reads what it needs itself.
 */
export type StrategyTrigger = {kind: 'candle'} | {kind: 'interval'; intervalMs: number};

/**
 * The venue reads an interval strategy makes beyond what the broker interface covers: bars across a
 * universe, positions, account equity, and the orders already working.
 *
 * Narrowed to those four rather than typed as the whole `AlpacaAPI`, so it states what a strategy
 * depends on and so a backtest can answer them from history instead of implementing a venue.
 */
export interface TriggerVenue extends Pick<AlpacaAPI, 'getStockBars'> {
  getAccount(): Promise<Pick<Account, 'cash' | 'equity'>>;
  getOrders(params: {status: string; symbols?: string}): Promise<Pick<Order, 'symbol' | 'type'>[]>;
  getPositions(): Promise<Pick<Position, 'avg_entry_price' | 'current_price' | 'qty' | 'symbol'>[]>;
}

/**
 * The order-placing calls an interval strategy makes. Narrowed from `TradingSessionBroker` for the
 * same reason as {@link TriggerVenue}; no caller reads either result back, so widen them when one
 * needs to.
 */
export interface TriggerBroker {
  cancelOpenOrders(pair: TradingPair): Promise<unknown>;
  placeMarketOrder(pair: TradingPair, options: Omit<MarketOrderOptions, 'type'>): Promise<unknown>;
  placeStopOrder(pair: TradingPair, options: Omit<StopOrderOptions, 'type' | 'sizeInCounter'>): Promise<unknown>;
}

/**
 * What an interval-driven strategy is handed on each wake-up. User-facing text goes through the
 * strategy's own `onMessage`, as a candle-driven strategy's does.
 */
export interface TriggerContext {
  /**
   * Venue endpoints the broker interface does not cover, present when the account is an Alpaca one.
   * Built by the runtime, as a report's is, so a strategy never holds the account's credentials.
   */
  api: TriggerVenue | undefined;
  broker: TriggerBroker;
  /**
   * Reads the clock. Injected rather than taken from `Date.now()` so a replay can drive the same
   * decision through a past month, which is what lets a backtest measure the code that trades.
   */
  now: () => number;
}
