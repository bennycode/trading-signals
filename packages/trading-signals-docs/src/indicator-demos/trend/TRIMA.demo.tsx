import {TRIMA as TRIMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const TRIMA: IndicatorConfig = {
  chartTitle: 'TRIMA (10)',
  color: '#a855f7',
  createIndicator: () => new TRIMAClass(10),
  description: 'Triangular Moving Average',
  details:
    'A triangular moving average gives the most weight to the middle of the window. In this example, `TRIMA(10)` uses the weights `1, 2, 3, 4, 5, 5, 4, 3, 2, 1` and divides the weighted sum by 30.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'trima',
  name: 'TRIMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
