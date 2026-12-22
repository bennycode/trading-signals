import {MOM as MOMClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const MOM: IndicatorConfig = {
  chartTitle: 'Momentum (5)',
  color: '#84cc16',
  createIndicator: () => new MOMClass(5),
  description: 'Momentum',
  details:
    'MOM measures a price change in the same units as the price. With `MOM(5)`, a rise from 50 five candles ago to 53 now gives you `3`. Use [ROC](/indicators/momentum/roc) to measure the change relative to the starting price.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'mom',
  name: 'MOM',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'MOM',
};
