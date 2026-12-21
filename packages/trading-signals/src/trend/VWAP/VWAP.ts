import {IndicatorInputShape, TradingSignal, TrendIndicatorSeries} from '../../base/Indicator.js';
import type {HighLowCloseVolume} from '../../base/Candle.type.js';
import {getTypicalPrice} from '../../util/candle/getTypicalPrice.js';

/**
 * Volume-Weighted Average Price (VWAP)
 * Type: Trend
 *
 * The Volume-Weighted Average Price (VWAP) represents the average price a security has traded at throughout the day, weighted by both volume and price.
 *
 * Formula: VWAP = (Sum of (Price × Volume)) / Total Volume
 *
 * Interpretation:
 * A close above the VWAP means buyers are paying more than the session's average price, which is bullish; a close
 * below it is bearish.
 *
 * @see https://www.investopedia.com/terms/v/vwap.asp
 */
export class VWAP extends TrendIndicatorSeries<HighLowCloseVolume<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME;

  #cumulativeTypicalPriceVolume = 0;
  #cumulativeVolume = 0;
  #previousTypicalPriceVolume = 0;
  #previousVolume = 0;
  #lastClose?: number;

  constructor() {
    super();
  }

  override getRequiredInputs() {
    return 1;
  }

  override update(candle: HighLowCloseVolume<number>, replace: boolean) {
    // Keep the totals from before this candle. Subtracting a large trade can lose smaller earlier ones.
    if (!replace) {
      this.#previousTypicalPriceVolume = this.#cumulativeTypicalPriceVolume;
      this.#previousVolume = this.#cumulativeVolume;
    }

    this.#lastClose = candle.close;
    this.#cumulativeTypicalPriceVolume = this.#previousTypicalPriceVolume + getTypicalPrice(candle) * candle.volume;
    this.#cumulativeVolume = this.#previousVolume + candle.volume;

    const replacesResult = replace && this.result !== undefined;

    if (this.#cumulativeVolume === 0) {
      if (replacesResult) {
        this.rollbackLastResult();
      }
      return null;
    }

    const vwap = this.#cumulativeTypicalPriceVolume / this.#cumulativeVolume;
    return this.setResult(vwap, replacesResult);
  }

  protected calculateSignalState(result?: number | null) {
    if (result === null || result === undefined || this.#lastClose === undefined) {
      return TradingSignal.UNKNOWN;
    }

    if (this.#lastClose > result) {
      return TradingSignal.BULLISH;
    }

    if (this.#lastClose < result) {
      return TradingSignal.BEARISH;
    }

    return TradingSignal.SIDEWAYS;
  }
}
