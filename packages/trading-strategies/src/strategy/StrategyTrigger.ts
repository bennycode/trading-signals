import type {AlpacaAPI} from '@typedtrader/exchange';
import type {TradingSessionBroker} from '../trader/index.js';

/**
 * How the runtime wakes a strategy.
 *
 * A candle-driven strategy reacts to one instrument's price, which is what a pair's candle stream
 * carries. A portfolio strategy decides about a whole universe at once, so no single pair's candles
 * could drive it: it runs on a clock and reads what it needs itself.
 */
export type StrategyTrigger = {kind: 'candle'} | {kind: 'interval'; intervalMs: number};

/**
 * What an interval-driven strategy is handed on each wake-up. User-facing text goes through the
 * strategy's own `onMessage`, as a candle-driven strategy's does.
 */
export interface TriggerContext {
  /**
   * Venue endpoints the broker interface does not cover, present when the account is an Alpaca one.
   * Built by the runtime, as a report's is, so a strategy never holds the account's credentials.
   */
  api: AlpacaAPI | undefined;
  broker: TradingSessionBroker;
}
