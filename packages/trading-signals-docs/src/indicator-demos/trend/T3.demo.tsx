import {T3 as T3Class} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const T3: IndicatorConfig = {
  chartTitle: 'T3 (5)',
  color: '#22d3ee',
  createIndicator: () => new T3Class(5),
  description: 'Tillson T3 Moving Average',
  details:
    'T3 passes prices through six exponential moving averages in sequence and combines the last four results. The `volumeFactor` controls the weights in that combination. It defaults to 0.7, and the indicator needs only prices as input.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 't3',
  name: 'T3',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
