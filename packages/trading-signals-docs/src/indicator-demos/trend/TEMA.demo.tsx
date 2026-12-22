import {TEMA as TEMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const TEMA: IndicatorConfig = {
  chartTitle: 'TEMA (9)',
  color: '#eab308',
  createIndicator: () => new TEMAClass(9),
  description: 'Triple Exponential Moving Average',
  details:
    'TEMA smooths prices with three successive exponential moving averages (EMAs). To reduce lag, it combines the three results as `3 × first − 3 × second + third`. In this example, each EMA uses a nine-candle interval.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'tema',
  name: 'TEMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
