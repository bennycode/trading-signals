import type {CandleFeed, Fill, OneMinuteBatchedCandle, TradingPair} from '@typedtrader/exchange';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import type {AccountSnapshot} from './AccountSnapshot.js';
import type {DesiredOrder, RouteOutcome} from './OrderRouter.js';

/** What a strategy decides from: one reading of the account, and the market. */
export type StrategyContext = {
  readonly market: Pick<CandleFeed, 'getRecentCandles' | 'getRecentCandlesForPairs'>;
  readonly now: number;
  /** The instruments the strategy owns on the account. */
  readonly owned: readonly TradingPair[];
  readonly snapshot: AccountSnapshot;
};

/**
 * For each instrument the strategy decided about, every order it wants working there; an empty list
 * wants none. An instrument left out keeps the orders it has. Instruments are routed in the order
 * given, so a strategy that sells before it buys lists its sells first.
 */
export type Decision = readonly {readonly orders: readonly DesiredOrder[]; readonly pair: TradingPair}[];

/** What became of each instrument a decision was about. */
export type DecisionOutcome = readonly {readonly outcomes: readonly RouteOutcome[]; readonly pair: TradingPair}[];

/** A strategy that decides about any number of instruments, and is asked to on a clock. */
export type AccountStrategy = {
  /** Unique on the account: it names the strategy in the journal and as an instrument's owner. */
  readonly id: string;
  /** How long after one decision the next is asked for. */
  readonly everyMs: number;
  /**
   * Instruments the user gave the strategy, positions held by hand included, as adding a candle
   * strategy on a pair gives it that pair. Each is claimed before a decision while nobody owns it and
   * nothing is working on it: an order placed by hand would sell or buy beside the strategy's own.
   */
  readonly takes?: readonly TradingPair[];
  /**
   * The slot a stop placed by hand under one of {@link takes} is taken over into, for a strategy that
   * exists to manage that stop. Without it, such a stop keeps the instrument from being claimed.
   */
  readonly stopSlot?: string;
  decide(context: StrategyContext): Promise<Decision>;
  /** Hears what became of a decision, so it can tell its user or remember what is done. */
  onOutcome?(outcome: DecisionOutcome): Promise<void> | void;
};

/** What a candle strategy decides from: its instrument's newest minute, and what it holds there. */
export type CandleContext = StrategyContext & {
  readonly candle: OneMinuteBatchedCandle;
  readonly pair: TradingPair;
  readonly state: TradingSessionState;
};

/**
 * A strategy that trades one instrument and decides on each closed minute of it. It hears the fills of
 * its own orders, which is how it learns what a position cost.
 */
export type CandleStrategy = {
  /** Runs once before the first candle, with the history the strategy warms up on. */
  init?(market: StrategyContext['market'], pair: TradingPair): Promise<void>;
  decide(context: CandleContext): Promise<Decision>;
  onFill?(fill: Fill, state: TradingSessionState): Promise<void>;
  onOutcome?(outcome: DecisionOutcome): Promise<void> | void;
};
