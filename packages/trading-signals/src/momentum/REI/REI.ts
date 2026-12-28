import type {HighLowClose} from '../../base/Candle.type.js';
import {IndicatorInputShape, TradingSignal, TrendIndicatorSeries} from '../../base/Indicator.js';
import type {SignalThresholds} from '../../base/SignalThresholds.type.js';
import {pushUpdate} from '../../util/array/pushUpdate.js';

/**
 * Range Expansion Index (REI)
 * Type: Momentum Oscillator
 *
 * The Range Expansion Index (REI) is a momentum oscillator, measuring the velocity and magnitude of directional price movements. Developed by Thomas DeMark, it compares the current day's range to the average range over a given period. It quantifies whether the current price range represents a contraction or expansion compared to the average. The REI is most typically used on an 8 day timeframe. Extreme REI values often signal potential reversal points, as they reflect sharp directional moves that may not be sustainable.
 *
 * Interpretation:
 * According to Thomas DeMark, potential shifts in momentum when the REI rises above +60 and then drops below (price weakness). Conversely, when it falls below -60 and then climbs back above, it may signal price strength.
 *
 * - REI > +60: Overbought condition — strong upward momentum that may be unsustainable (when crossed from above)
 * - REI between +60 and -60: Neutral zone — the market is neither gaining upward strength nor showing downside pressure
 * - REI < -60: Oversold condition — strong downward momentum that could reverse (when crossed from below)
 *
 * @see https://en.wikipedia.org/wiki/Range_expansion_index
 * @see https://www.quantifiedstrategies.com/range-expansion-index/
 * @see https://www.prorealcode.com/prorealtime-indicators/range-expansion-index-rei/
 * @see https://github.com/EarnForex/Range-Expansion-Index
 * @see https://www.sierrachart.com/index.php?page=doc/StudiesReference.php&ID=448
 */
export class REI extends TrendIndicatorSeries<HighLowClose<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;

  readonly #highs: number[] = [];
  readonly #lows: number[] = [];
  readonly #closes: number[] = [];

  public readonly interval: number;
  readonly #overbought: number;
  readonly #oversold: number;

  constructor(interval: number, {overbought = 60, oversold = -60}: SignalThresholds = {}) {
    super();
    this.interval = interval;
    this.#overbought = overbought;
    this.#oversold = oversold;
  }

  protected calculateSignalState(result?: number | null | undefined) {
    const hasResult = result !== null && result !== undefined;
    const isOverbought = hasResult && result > this.#overbought;
    const isOversold = hasResult && result < this.#oversold;

    switch (true) {
      case !hasResult:
        return TradingSignal.UNKNOWN;
      case isOverbought:
        return TradingSignal.BULLISH;
      case isOversold:
        return TradingSignal.BEARISH;
      default:
        return TradingSignal.SIDEWAYS;
    }
  }

  override getRequiredInputs() {
    return this.interval + 8;
  }

  #calculateN(j: number) {
    if (
      this.#highs[j - 2] < this.#closes[j - 7] &&
      this.#highs[j - 2] < this.#closes[j - 8] &&
      this.#highs[j] < this.#highs[j - 5] &&
      this.#highs[j] < this.#highs[j - 6]
    ) {
      return 0;
    }
    return 1;
  }

  #calculateM(j: number) {
    if (
      this.#lows[j - 2] > this.#closes[j - 7] &&
      this.#lows[j - 2] > this.#closes[j - 8] &&
      this.#lows[j] > this.#lows[j - 5] &&
      this.#lows[j] > this.#lows[j - 6]
    ) {
      return 0;
    }
    return 1;
  }

  override update(candle: HighLowClose<number>, replace: boolean) {
    const maxLength = this.getRequiredInputs();

    pushUpdate({array: this.#highs, item: candle.high, maxLength, replace});
    pushUpdate({array: this.#lows, item: candle.low, maxLength, replace});
    pushUpdate({array: this.#closes, item: candle.close, maxLength, replace});

    /*
     * We need at least interval + 8 candles for REI calculation
     * REI uses data from prior periods for comparison
     */
    if (this.#highs.length < maxLength) {
      return null;
    }

    // Calculate sum for the interval period
    let subValueSum = 0;
    let absValueSum = 0;

    const limitIndex = this.#highs.length - 1;

    for (let j = limitIndex; j > limitIndex - this.interval; j--) {
      const diffHighs = this.#highs[j] - this.#highs[j - 2];
      const diffLows = this.#lows[j] - this.#lows[j - 2];

      const n = this.#calculateN(j);
      const m = this.#calculateM(j);
      const s = diffHighs + diffLows;

      const subValue = n * m * s;
      const absDailyValue = Math.abs(diffHighs) + Math.abs(diffLows);

      subValueSum += subValue;
      absValueSum += absDailyValue;
    }

    // Prevent division by 0
    if (absValueSum === 0) {
      return this.setResult(0, replace);
    }

    const rei = (subValueSum / absValueSum) * 100;
    return this.setResult(rei, replace);
  }
}
