import {NotEnoughDataError} from '../error/NotEnoughDataError.js';
import type {
  HighLow,
  HighLowClose,
  HighLowCloseVolume,
  OpenHighLowClose,
  OpenHighLowCloseVolume,
} from './Candle.type.js';
import type {SignalThresholds} from './SignalThresholds.type.js';

type Nullable<Result> = Result | null;

/**
 * The candle fields an indicator consumes. TypeScript's input types are erased at runtime,
 * so generic consumers (CLIs, strategy builders, docs) need this as a value to know which
 * part of a candle to feed into `add()` without hardcoding knowledge per indicator.
 */
export const IndicatorInputShape = {
  HIGH_LOW: 'high-low',
  HIGH_LOW_CLOSE: 'high-low-close',
  HIGH_LOW_CLOSE_VOLUME: 'high-low-close-volume',
  OPEN_HIGH_LOW_CLOSE: 'open-high-low-close',
  OPEN_HIGH_LOW_CLOSE_VOLUME: 'open-high-low-close-volume',
  /** A single price per bar, the close by convention. */
  PRICE: 'price',
  /** A single volume per bar. */
  VOLUME: 'volume',
} as const;

export type IndicatorInputShapes = (typeof IndicatorInputShape)[keyof typeof IndicatorInputShape];

/**
 * Maps an indicator's `Input` generic to the {@link IndicatorInputShape} literals it may declare,
 * so a wrong shape, or a missing one on a new indicator, fails to compile. Checked from the widest
 * candle down, because candle types extend each other structurally.
 *
 * A price and a volume are both a plain number, so those two the compiler cannot separate: that
 * single choice is the indicator's to state, beside the `update` that reads the series. Everything
 * else follows from the input type. Indicators with a custom input (e.g. another indicator's result
 * type) map to `never` — they have no generic candle shape to declare. Generic consumers holding an
 * indicator with an `unknown` input see the full union.
 */
export type InputShapeOf<Input> = unknown extends Input
  ? IndicatorInputShapes
  : Input extends number
    ? typeof IndicatorInputShape.PRICE | typeof IndicatorInputShape.VOLUME
    : Input extends OpenHighLowCloseVolume<number>
      ? typeof IndicatorInputShape.OPEN_HIGH_LOW_CLOSE_VOLUME
      : Input extends HighLowCloseVolume<number>
        ? typeof IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME
        : Input extends OpenHighLowClose<number>
          ? typeof IndicatorInputShape.OPEN_HIGH_LOW_CLOSE
          : Input extends HighLowClose<number>
            ? typeof IndicatorInputShape.HIGH_LOW_CLOSE
            : Input extends HighLow<number>
              ? typeof IndicatorInputShape.HIGH_LOW
              : never;

/**
 * The candle fields behind each shape, for consumers that receive candles at runtime and have to
 * pick the parts an indicator reads. An empty list marks the two shapes that take a plain number.
 */
export const INPUT_SHAPE_FIELDS: Record<
  IndicatorInputShapes,
  readonly ('close' | 'high' | 'low' | 'open' | 'volume')[]
> = {
  [IndicatorInputShape.HIGH_LOW]: ['high', 'low'],
  [IndicatorInputShape.HIGH_LOW_CLOSE]: ['high', 'low', 'close'],
  [IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME]: ['high', 'low', 'close', 'volume'],
  [IndicatorInputShape.OPEN_HIGH_LOW_CLOSE]: ['open', 'high', 'low', 'close'],
  [IndicatorInputShape.OPEN_HIGH_LOW_CLOSE_VOLUME]: ['open', 'high', 'low', 'close', 'volume'],
  [IndicatorInputShape.PRICE]: [],
  [IndicatorInputShape.VOLUME]: [],
};

interface Indicator<Result = number, Input = number> {
  isStable: boolean;
  add(input: Input): Nullable<Result>;
  getRequiredInputs(): number;
  getResult(): Nullable<Result>;
  getResultOrThrow(): Result;
  replace(input: Input): Nullable<Result>;
  update(input: Input, replace: boolean): Nullable<Result>;
  updates(input: Input[], replace: boolean): Nullable<Result>[];
}

export const TradingSignal = {
  BEARISH: 'BEARISH',
  BULLISH: 'BULLISH',
  SIDEWAYS: 'SIDEWAYS',
  UNKNOWN: 'UNKNOWN',
} as const;

export type TradingSignals = (typeof TradingSignal)[keyof typeof TradingSignal];

/**
 * Implements common update behaviour among indicators.
 */
export abstract class TechnicalIndicator<
  Result,
  Input,
  State extends object = Record<string, never>,
> implements Indicator<Result, Input> {
  protected result: Result | undefined;
  protected state: State = {} as State;
  #previousState?: State;

  /**
   * The candle fields this indicator consumes, as a runtime value. The type ties the
   * declaration to the `Input` generic, so a mismatching shape fails to compile.
   */
  abstract readonly inputShape: InputShapeOf<Input>;

  abstract getRequiredInputs(): number;

  protected trackState(replace: boolean) {
    if (replace) {
      if (this.#previousState === undefined) {
        /*
         * A replacement before any input still needs a rollback baseline, so repeated
         * replacements of the first logical input remain replacements.
         */
        this.#previousState = structuredClone(this.state);
      } else {
        this.state = structuredClone(this.#previousState);
      }
    } else {
      this.#previousState = structuredClone(this.state);
    }
  }

  /**
   * Snapshot of the result and the mutable state, so two indicator instances fed the same
   * inputs can be compared.
   */
  getState() {
    return structuredClone({...this.state, result: this.result});
  }

  getResult() {
    try {
      return this.getResultOrThrow();
    } catch {
      return null;
    }
  }

  getResultOrThrow() {
    if (this.result === undefined) {
      throw new NotEnoughDataError(this.getRequiredInputs());
    }

    return this.result;
  }

  get isStable() {
    return this.result !== undefined;
  }

  add(input: Input) {
    return this.update(input, false);
  }

  replace(input: Input) {
    return this.update(input, true);
  }

  abstract update(input: Input, replace: boolean): Result | null;

  updates(inputs: readonly Input[], replace: boolean = false) {
    return inputs.map(input => this.update(input, replace));
  }
}

/**
 * Tracks results of an indicator over time.
 */
export abstract class IndicatorSeries<
  Input = number,
  State extends object = Record<string, never>,
> extends TechnicalIndicator<number, Input, State> {
  protected previousResult?: number;

  protected setResult(value: number, replace: boolean) {
    // When replacing the latest value, restore previous result first
    if (replace) {
      this.result = this.previousResult;
    }

    // Cache previous result
    this.previousResult = this.result;

    // Set new result
    return (this.result = value);
  }

  /**
   * Restores `result` to the previously committed state. Useful for sparse indicators
   * (e.g. swing-point or breakout detectors) whose `replace()` can invalidate a prior
   * emission without producing a new one — in that case the indicator must unwind its
   * last `setResult()` call rather than silently keep a stale value.
   */
  protected rollbackLastResult(): void {
    this.result = this.previousResult;
  }
}

/**
 * Calculates a signal for an indicator.
 */
export abstract class TrendIndicatorSeries<
  Input = number,
  SignalState = TradingSignals,
  State extends object = Record<string, never>,
> extends IndicatorSeries<Input, State> {
  protected abstract calculateSignalState(result?: number | null | undefined): SignalState;
  #signalState?: SignalState;
  #previousSignalState?: SignalState;
  #signalBeforePrevious?: SignalState;

  protected override setResult(value: number, replace: boolean) {
    const result = super.setResult(value, replace);

    // A replacement keeps the state of the bar before the replaced one
    if (!replace) {
      this.#signalBeforePrevious = this.#previousSignalState;
      this.#previousSignalState = this.#signalState ?? this.calculateSignalState(undefined);
    }

    /*
     * Judged now, while the indicator still holds the context of the bar behind this result, so a
     * signal can weigh the result against that bar's price or internal lines.
     */
    this.#signalState = this.calculateSignalState(result);

    return result;
  }

  protected override rollbackLastResult(): void {
    super.rollbackLastResult();
    this.#signalState = this.#previousSignalState;
    // Restore the comparison behind the earlier signal's hasChanged flag too.
    this.#previousSignalState = this.#signalBeforePrevious;
  }

  getSignal(): {
    state: SignalState;
    hasChanged: boolean;
  } {
    const currentState =
      this.result === undefined || this.#signalState === undefined
        ? this.calculateSignalState(this.getResult())
        : this.#signalState;
    const hasChanged = this.#previousSignalState !== undefined && this.#previousSignalState !== currentState;

    return {
      hasChanged,
      state: currentState,
    };
  }
}

/**
 * Counterpart to {@link TrendIndicatorSeries} for indicators whose result is a composite object
 * (multiple bands or lines) instead of a single number. Subclasses inherit previous-result
 * caching and signal-change detection instead of hand-rolling them per indicator.
 */
export abstract class TrendIndicator<
  Result,
  Input = number,
  State extends object = Record<string, never>,
  SignalState = TradingSignals,
> extends TechnicalIndicator<Result, Input, State> {
  protected abstract calculateSignalState(result?: Result | null | undefined): SignalState;
  protected previousResult?: Result;
  #signalState?: SignalState;
  #previousSignalState?: SignalState;

  protected setResult(value: Result, replace: boolean) {
    // When replacing the latest value, restore previous result first
    if (replace) {
      this.result = this.previousResult;
    }

    // Cache previous result
    this.previousResult = this.result;

    // A replacement keeps the state of the bar before the replaced one
    if (!replace) {
      this.#previousSignalState = this.#signalState ?? this.calculateSignalState(undefined);
    }

    // Judged now, while the indicator still holds the context of the bar behind this result
    this.#signalState = this.calculateSignalState(value);

    // Set new result
    return (this.result = value);
  }

  getSignal(): {
    state: SignalState;
    hasChanged: boolean;
  } {
    const currentState =
      this.result === undefined || this.#signalState === undefined
        ? this.calculateSignalState(this.getResult())
        : this.#signalState;
    const hasChanged = this.#previousSignalState !== undefined && this.#previousSignalState !== currentState;

    return {
      hasChanged,
      state: currentState,
    };
  }
}

/**
 * Most oscillators share one reading of the zero line. Above it means bullish pressure, below it
 * bearish. Oscillators that read the zero line differently implement their own signal.
 */
export abstract class ZeroCrossSeries<Input = number> extends TrendIndicatorSeries<Input> {
  protected calculateSignalState(result: number | null | undefined) {
    if (result === null || result === undefined) {
      return TradingSignal.UNKNOWN;
    }

    if (result > 0) {
      return TradingSignal.BULLISH;
    }

    if (result < 0) {
      return TradingSignal.BEARISH;
    }

    return TradingSignal.SIDEWAYS;
  }
}

/**
 * Threshold oscillators share one reading of their overbought/oversold bands: a reading inside the
 * overbought band means bullish pressure, one inside the oversold band bearish pressure. The
 * reported direction is the pressure itself, not trade advice. Oscillators that read their bands
 * differently implement their own signal.
 */
export abstract class ThresholdCrossSeries<
  Input = number,
  State extends object = Record<string, never>,
> extends TrendIndicatorSeries<Input, TradingSignals, State> {
  readonly #overbought: number;
  readonly #oversold: number;

  constructor({overbought, oversold}: Required<SignalThresholds>) {
    super();

    // Inverted bands would flag bullish pressure below the bearish band; when both bands meet at a single value, the oversold reading wins
    if (!Number.isFinite(overbought) || !Number.isFinite(oversold) || oversold > overbought) {
      throw new Error(
        `The oversold threshold ("${oversold}") has to be at or below the overbought threshold ("${overbought}").`
      );
    }

    this.#overbought = overbought;
    this.#oversold = oversold;
  }

  protected calculateSignalState(result?: number | null | undefined) {
    if (result === null || result === undefined) {
      return TradingSignal.UNKNOWN;
    }

    if (result <= this.#oversold) {
      return TradingSignal.BEARISH;
    }

    if (result >= this.#overbought) {
      return TradingSignal.BULLISH;
    }

    return TradingSignal.SIDEWAYS;
  }
}
