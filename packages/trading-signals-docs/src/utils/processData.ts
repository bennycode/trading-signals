import {
  INPUT_SHAPE_FIELDS,
  SCALAR_INPUT_FIELD,
  IndicatorInputShape,
  type IndicatorInputShapes,
  type IndicatorSeries,
} from 'trading-signals';
import type {Candle} from '@typedtrader/exchange';
import type {PriceColumnKey} from './tableColumns';
import type {DemoIndicatorInput, DemoSignal, ProcessedIndicatorData} from './types';

interface ProcessDataOptions {
  /** Candle fields included in the row data (used by the table). */
  rowInputs: PriceColumnKey[];
  /** Skip the isStable check and always call getResult(). */
  alwaysStable?: boolean;
}

/** Narrower than `DemoIndicator`: every indicator routed through here yields a single numeric result. */
type SeriesIndicator = Pick<IndicatorSeries, 'isStable' | 'getResult' | 'getRequiredInputs'> & {
  readonly inputShape: IndicatorInputShapes;
  add(input: DemoIndicatorInput): unknown;
  getSignal?(): DemoSignal;
};

const candleField = (candle: Candle, key: PriceColumnKey) => Number(candle[key]);

export function makeProcessData(opts: ProcessDataOptions) {
  return (indicator: SeriesIndicator, candle: Candle): ProcessedIndicatorData => {
    const shape = indicator.inputShape;
    if (shape === IndicatorInputShape.PRICE || shape === IndicatorInputShape.VOLUME) {
      indicator.add(candleField(candle, SCALAR_INPUT_FIELD[shape]));
    } else {
      const payload: Record<string, number> = {};
      for (const key of INPUT_SHAPE_FIELDS[shape]) {
        payload[key] = candleField(candle, key);
      }
      indicator.add(payload);
    }
    const result = opts.alwaysStable ? indicator.getResult() : indicator.isStable ? indicator.getResult() : null;
    const row: ProcessedIndicatorData = {result};
    for (const key of opts.rowInputs) {
      row[key] = candleField(candle, key);
    }
    if (indicator.getSignal) {
      row.signal = indicator.getSignal();
    }
    return row;
  };
}
