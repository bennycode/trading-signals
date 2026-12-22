import {VWAP as VWAPClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const VWAP: IndicatorConfig = {
  chartTitle: 'VWAP',
  color: '#ef4444',
  createIndicator: () => new VWAPClass(),
  description: 'Volume Weighted Average Price',
  details:
    "VWAP averages each candle's typical price, `(high + low + close) / 3`, weighted by volume. A candle with twice the volume has twice the weight. The calculation includes every candle you add, so create a new `VWAP` instance to start a new session.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'vwap',
  name: 'VWAP',
  processData: makeProcessData({
    addInputs: ['high', 'low', 'close', 'volume'],
    alwaysStable: true,
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'Price',
};
