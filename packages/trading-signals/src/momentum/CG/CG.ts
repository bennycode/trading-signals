import {SMA} from '../../trend/SMA/SMA.js';
import {IndicatorInputShape, TradingSignal, TrendIndicatorSeries} from '../../base/Indicator.js';
import {pushUpdate} from '../../util/array/pushUpdate.js';

/**
 * Center of Gravity (CG)
 * Type: Momentum
 *
 * Implementation of the Center of Gravity (CG) oscillator by John Ehlers. The Center of Gravity (CG) aims to identify turning points in price action with minimal lag (leading indicator). Peaks and troughs in CG can precede actual price highs and lows. The CG is often paired with its own signal line for entry/exit triggers.
 *
 * Interpretation:
 * Crossing the zero line may suggest a shift in trend.
 *
 * Note:
 * - According to the specification, the price inputs shall be calculated the following way: ((High Price + Low Price) / 2)
 * - The selected interval should be half the dominant cycle length (signal line)
 * - If the interval gets too short, the CG oscillator loses its smoothing and gets a little too nervous for profitable trading
 * @see http://www.mesasoftware.com/papers/TheCGOscillator.pdf
 */
export class CG extends TrendIndicatorSeries {
  override readonly inputShape = IndicatorInputShape.PRICE;

  public signal: SMA;

  public readonly prices: number[] = [];

  override get isStable() {
    return this.signal.isStable;
  }

  public readonly interval: number;
  public readonly signalInterval: number;

  constructor(interval: number, signalInterval: number) {
    super();
    this.interval = interval;
    this.signalInterval = signalInterval;
    this.signal = new SMA(signalInterval);
  }

  override getRequiredInputs() {
    // The price that fills the window yields the first CG reading, which is also the signal line's first input.
    return this.interval + this.signal.getRequiredInputs() - 1;
  }

  protected calculateSignalState(result?: number | null | undefined) {
    const hasResult = result !== null && result !== undefined;
    const signalValue = this.signal.getResult();
    const hasSignal = signalValue !== null;
    const isAboveSignal = hasResult && hasSignal && result > signalValue;
    const isBelowSignal = hasResult && hasSignal && result < signalValue;

    switch (true) {
      case !hasResult || !hasSignal:
        return TradingSignal.UNKNOWN;
      case isAboveSignal:
        return TradingSignal.BULLISH;
      case isBelowSignal:
        return TradingSignal.BEARISH;
      default:
        return TradingSignal.SIDEWAYS;
    }
  }

  update(price: number, replace: boolean) {
    pushUpdate({array: this.prices, item: price, maxLength: this.interval, replace: replace});

    // The center of a partly filled window shifts with every added price, even when the price itself stands still
    if (this.prices.length < this.interval) {
      return null;
    }

    let nominator = 0;
    let denominator = 0;

    for (let i = 0; i < this.prices.length; ++i) {
      const price = this.prices[i];
      nominator = nominator + price * (i + 1);
      denominator = denominator + price;
    }

    const cg = denominator > 0 ? nominator / denominator : 0;

    this.signal.update(cg, replace);

    if (this.signal.isStable) {
      return this.setResult(cg, replace);
    }

    return null;
  }
}
