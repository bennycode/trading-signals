import {ATR} from '../../volatility/ATR/ATR.js';
import {IndicatorInputShape, IndicatorSeries} from '../../base/Indicator.js';
import type {MovingAverage} from '../MA/MovingAverage.js';
import type {MovingAverageTypes} from '../MA/MovingAverageTypes.js';
import type {HighLowClose} from '../../base/Candle.type.js';
import {WSMA} from '../WSMA/WSMA.js';

/**
 * Directional Movement Index (DMI / DX)
 * Type: Trend (using +DI & -DI)
 *
 * The DX was developed by John Welles Wilder (Jr.). and may help traders assess the strength of a trend (momentum)
 * and direction of the trend.
 *
 * If there is no change in the trend, then the DX is `0`. The return value increases when there is a stronger trend
 * (either negative or positive). To detect if the trend is bullish or bearish you have to compare +DI and -DI. When
 * +DI is above -DI, then there is more upward pressure than downward pressure in the market.
 *
 * @see https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/dmi
 */
export class DX extends IndicatorSeries<HighLowClose<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;

  readonly #movesUp: MovingAverage;
  readonly #movesDown: MovingAverage;
  #previousCandle?: HighLowClose<number>;
  #secondLastCandle?: HighLowClose<number>;
  readonly #atr: ATR;
  public mdi?: number;
  public pdi?: number;

  public readonly interval: number;

  constructor(interval: number, SmoothingIndicator: MovingAverageTypes = WSMA) {
    super();
    this.interval = interval;
    this.#atr = new ATR(this.interval, SmoothingIndicator);
    this.#movesDown = new SmoothingIndicator(this.interval);
    this.#movesUp = new SmoothingIndicator(this.interval);
  }

  #updateState(candle: HighLowClose<number>, pdm: number, mdm: number, replace: boolean): void {
    this.#atr.update(candle, replace);
    this.#movesUp.update(pdm, replace);
    this.#movesDown.update(mdm, replace);
    this.#secondLastCandle = this.#previousCandle;
    this.#previousCandle = candle;
  }

  override getRequiredInputs() {
    return this.#movesUp.getRequiredInputs();
  }

  update(candle: HighLowClose<number>, replace: boolean) {
    // The first candle has no predecessor, even when corrected repeatedly.
    if (replace) {
      this.#previousCandle = this.#secondLastCandle;
    }

    if (!this.#previousCandle) {
      this.#updateState(candle, 0, 0, replace);
      return null;
    }

    const currentHigh = candle.high;
    const previousHigh = this.#previousCandle.high;

    const currentLow = candle.low;
    const previousLow = this.#previousCandle.low;

    const higherHigh = currentHigh - previousHigh;
    const lowerLow = previousLow - currentLow;

    const noHigherHighs = higherHigh < 0;
    const lowsRise = higherHigh < lowerLow;

    const pdm = noHigherHighs || lowsRise ? 0 : higherHigh;

    const noLowerLows = lowerLow < 0;
    const highsRise = lowerLow < higherHigh;

    const mdm = noLowerLows || highsRise ? 0 : lowerLow;

    this.#updateState(candle, pdm, mdm, replace);

    if (this.#movesUp.isStable) {
      const atr = this.#atr.getResultOrThrow();

      // Flat candles have no price range, so there is no directional movement to measure
      if (atr === 0) {
        this.pdi = 0;
        this.mdi = 0;
        return this.setResult(0, replace);
      }

      this.pdi = this.#movesUp.getResultOrThrow() / atr;
      this.mdi = this.#movesDown.getResultOrThrow() / atr;

      const dmDiff = Math.abs(this.pdi - this.mdi);
      const dmSum = this.pdi + this.mdi;

      if (dmSum === 0) {
        return this.setResult(0, replace);
      }

      return this.setResult((dmDiff / dmSum) * 100, replace);
    }

    return null;
  }
}
