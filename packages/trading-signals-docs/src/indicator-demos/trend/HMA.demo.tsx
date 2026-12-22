import {HMA as HMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const HMA: IndicatorConfig = {
  chartTitle: 'HMA (14)',
  color: '#14b8a6',
  createIndicator: () => new HMAClass(14),
  description: 'Hull Moving Average',
  details:
    'The Hull moving average combines weighted moving averages (WMAs) to reduce lag. In this example, `HMA(14)` doubles the seven-period WMA and subtracts the 14-period WMA. It then smooths the difference with a three-period WMA.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'hma',
  name: 'HMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
