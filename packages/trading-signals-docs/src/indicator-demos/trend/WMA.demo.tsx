import {WMA as WMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const WMA: IndicatorConfig = {
  chartTitle: 'WMA (5)',
  color: '#10b981',
  createIndicator: () => new WMAClass(5),
  description: 'Weighted Moving Average',
  details:
    'A weighted moving average gives newer prices more weight. In this example, `WMA(5)` assigns the weights `1, 2, 3, 4, 5` from oldest to newest and divides the weighted sum by 15.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'wma',
  name: 'WMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
