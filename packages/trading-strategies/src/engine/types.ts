import type Big from 'big.js';
import type {StringValue} from 'ms';
import type {Candle, FeeRate, OneMinuteBatchedCandle} from '@typedtrader/exchange';
import type {MarketType} from '../strategy/MarketType.js';

/** A size written on a rule. `'all'` means the whole balance or the whole position. */
export type Amount = Big | string | number | 'all';

/** A base-denominated buy cannot be sized `'all'`: without a price there is no share count to derive. */
export type ExplicitAmount = Big | string | number;

/** A size written on a rule, or read from facts at evaluation time when it comes from config. */
export type Sizing<F, A = Amount> = A | ((facts: F) => A);

export interface PositionFacts {
  /** Average price paid across every entry fill, weighted by size. Fees billed on top of the price are not in it. */
  readonly entryPrice: Big;
  /**
   * The most favourable price seen since the position opened, which is the running high for a
   * long. Named for the position's benefit rather than the chart's direction, so that a short's
   * running low will read the same way without renaming every trailing-stop rule.
   */
  readonly bestPrice: Big;
  readonly side: 'long';
  readonly size: Big;
  /** Profit in percent, positive whenever the position is winning. */
  readonly unrealizedPct: Big;
}

export interface ExitFacts {
  /**
   * What the exit actually got: the price its fill reported, or the candle close when the position
   * turned out to be gone without a fill of ours. A rule that prices its next entry off the last
   * exit therefore works from a traded price.
   */
  readonly price: Big;
  /** Whether the rule behind this exit ended the strategy, as `stopLoss()` does. */
  readonly final: boolean;
}

/**
 * Everything a rule may read. Rules get no access to the strategy instance, the broker or the
 * clock, which is what lets the engine evaluate them in any order and skip the ones it does not
 * reach.
 */
export type Facts<Config, Indicators> = {
  readonly candle: OneMinuteBatchedCandle;
  /** Candle close as a number, ready to compare against indicator results. */
  readonly close: number;
  readonly config: Config;
  /** How many positions this strategy has opened. */
  readonly entries: number;
  /** How many positions this strategy has closed. */
  readonly exits: number;
  /** What the broker charges, for a rule whose price has to leave a profit after fees. */
  readonly feeRates: FeeRate;
  readonly high: number;
  /** The exit this strategy made most recently, or `null` until it has closed a position. */
  readonly lastExit: ExitFacts | null;
  readonly low: number;
  /** The open position, or `null` while flat. */
  readonly position: PositionFacts | null;
} & Indicators;

/** A condition judged on the facts of one evaluation. */
export type Condition<F> = (facts: F) => boolean;

/**
 * A condition that counts only at the moment it turns true, which is what a crossing is: `becomes`
 * wraps it so the engine compares each evaluation against the one before instead of matching for
 * as long as the condition stays true. Built by {@link becomes}.
 */
export interface Crossing<F> {
  becomes: Condition<F>;
}

interface RuleBase<F> {
  /** Why this rule fired, shown to the user and recorded on the order. */
  because: string | ((facts: F) => string);
  /**
   * Limit price. A rule without it, or one whose callback returns `undefined`, places a market
   * order.
   *
   * Do not rename this to anything `Array.prototype` also has (`at`, `find`, `some`): a rule slot
   * accepts one rule or an array of them, and a name both shapes carry leaves the callback's
   * facts untyped.
   */
  limit?: (facts: F) => Big | undefined;
  /**
   * Overrides the strategy's `interval` for this one rule: it is then
   * evaluated only when a bar of this size completes, and reads `close`, `high` and `low` from
   * that bar. `'1m'` is the candle itself, which is what a protective rule wants.
   */
  timeframe?: StringValue;
  when: 'always' | Condition<F> | Crossing<F>;
}

/**
 * A rule that opens a position. `spend` is counter currency (cash), `quantity` is base asset
 * (shares or coins); the engine derives the order side from the slot the rule sits in.
 */
export type OpenRule<F> = RuleBase<F> &
  ({quantity?: never; spend: Sizing<F>} | {quantity: Sizing<F, ExplicitAmount>; spend?: never});

/** A rule that closes a position. Omitting `quantity` closes all of it. */
export type CloseRule<F> = RuleBase<F> & {
  quantity?: Sizing<F>;
  /**
   * `'finish'` makes the exit terminal: the engine keeps re-placing it until the position is
   * gone, never opens again, and then tears the session down.
   */
  then?: 'finish';
};

/**
 * An indicator the engine drives. The input type an indicator consumes is erased here on
 * purpose: {@link every} binds it when the indicator is declared, so a definition's generics stay
 * free of it and inference reaches the rules.
 */
export interface IndicatorHandle<Result> {
  add(candle: OneMinuteBatchedCandle): void;
  getResult(): Result | null | undefined;
  /**
   * Handed the bars the declaration's `history` asked for, before the first live candle. A handle
   * that wants no history leaves this out and the engine fetches nothing for it.
   */
  warmUp?(candles: Candle[]): void;
}

export interface IndicatorDeclaration<Result, Config> {
  create: (config: Config) => IndicatorHandle<Result>;
  /**
   * Past bars the engine fetches from the broker before the session starts, so a strategy that
   * needs history to decide anything can trade from its first live candle instead of waiting
   * days for it. Declarations asking for the same bars share one fetch.
   */
  history?: {count: number; interval: StringValue};
}

export type IndicatorResults<Indicators> = {
  [Name in keyof Indicators]: Indicators[Name] extends IndicatorDeclaration<infer Result, infer _Config>
    ? Result
    : never;
};

export interface StrategyDefinition<Config, Indicators> {
  /** Package-style identifier the registry and the database store, e.g. `@typedtrader/strategy-x`. */
  name: string;
  /** Indicators the engine creates, feeds and warms up. Rules read their results by these names. */
  indicators?: Indicators;
  /**
   * How often rules are evaluated. The engine runs them when a bar of this size completes, and
   * reports `close`, `high` and `low` from that bar. Omit it, or set `'1m'`, to judge every
   * candle, which is what a rule reading something other than an indicator wants. A single rule
   * can opt out with its own `timeframe`.
   */
  interval?: StringValue;
  /**
   * How far above the anchor a new high has to reach before it becomes the anchor, as a percent.
   * Without it every higher high moves the anchor, which for a trailing exit means the exit
   * tightens on every tick up; with it the anchor holds until the move is worth following.
   */
  ratchetBy?: (config: Config) => string | undefined;
  long: {
    close?:
      | CloseRule<Facts<Config, IndicatorResults<Indicators>>>
      | CloseRule<Facts<Config, IndicatorResults<Indicators>>>[];
    open?:
      | OpenRule<Facts<Config, IndicatorResults<Indicators>>>
      | OpenRule<Facts<Config, IndicatorResults<Indicators>>>[];
  };
  markets: readonly MarketType[];
}
