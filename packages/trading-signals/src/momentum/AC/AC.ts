import {SMA} from '../../trend/SMA/SMA.js';
import type {HighLow} from '../../base/Candle.type.js';
import {IndicatorInputShape, ZeroCrossSeries} from '../../base/Indicator.js';
import {AO} from '../AO/AO.js';
import {MOM} from '../MOM/MOM.js';

/**
 * Accelerator Oscillator (AC)
 * Type: Momentum
 *
 * The Accelerator Oscillator (AC) is an indicator used to detect when a momentum changes. It has been developed by Bill Williams. If the momentum in an uptrend is starting to slow down, that could suggest that there is less interest in the asset. This typically leads to selling. In the inverse, momentum to the downside will start to slow down before buy orders come in. The Accelerator Oscillator also looks at whether there is an acceleration in the change of momentum.
 *
 * @see https://www.thinkmarkets.com/en/indicators/bill-williams-accelerator/
 * @see https://help.quantower.com/quantower/analytics-panels/chart/technical-indicators/oscillators/accelerator-oscillator
 */
export class AC extends ZeroCrossSeries<HighLow<number>> {
  override readonly inputShape = IndicatorInputShape.HIGH_LOW;

  public readonly ao: AO;
  public readonly momentum: MOM;
  public readonly signal: SMA;
  public readonly shortAO: number;
  public readonly longAO: number;
  public readonly signalInterval: number;

  constructor(shortAO: number, longAO: number, signalInterval: number) {
    super();
    this.shortAO = shortAO;
    this.longAO = longAO;
    this.signalInterval = signalInterval;
    this.ao = new AO(shortAO, longAO);
    this.momentum = new MOM(1);
    this.signal = new SMA(signalInterval);
  }

  override getRequiredInputs() {
    // The bar that yields the first AO result is also the signal SMA's first input.
    return this.ao.getRequiredInputs() + this.signal.getRequiredInputs() - 1;
  }

  update(input: HighLow<number>, replace: boolean) {
    const ao = this.ao.update(input, replace);
    // An AO of exactly 0 is a legitimate reading (both averages are equal) and must still feed the signal line
    if (ao !== null) {
      this.signal.update(ao, replace);
      if (this.signal.isStable) {
        const result = this.setResult(ao - this.signal.getResultOrThrow(), replace);
        this.momentum.update(result, replace);
        return result;
      }
    }
    return null;
  }
}
