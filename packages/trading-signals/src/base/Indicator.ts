import type {SignalThresholds} from './SignalThresholds.type.js';
import {IndicatorSeries, TechnicalIndicator} from './TechnicalIndicator.js';
import {TradingSignal, type TradingSignals} from './TradingSignal.js';

export * from './IndicatorInputShape.js';
export * from './TechnicalIndicator.js';
export * from './TradingSignal.js';

/** The first signal has nothing to differ from, so it does not count as a change. */
function compareSignals<SignalState>(state: SignalState, previousState: SignalState | undefined) {
  return {hasChanged: previousState !== undefined && previousState !== state, state};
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

  getSignal() {
    const currentState =
      this.result === undefined || this.#signalState === undefined
        ? this.calculateSignalState(this.getResult())
        : this.#signalState;

    return compareSignals(currentState, this.#previousSignalState);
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

  getSignal() {
    const currentState =
      this.result === undefined || this.#signalState === undefined
        ? this.calculateSignalState(this.getResult())
        : this.#signalState;

    return compareSignals(currentState, this.#previousSignalState);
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
