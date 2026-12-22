import {IQR as IQRClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const IQR: IndicatorConfig = {
  chartTitle: 'IQR (13)',
  color: '#6366f1',
  createIndicator: () => new IQRClass(13),
  description: 'Interquartile Range',
  details:
    'The interquartile range measures the spread of the middle 50% of values. If the lower quartile is 98 and the upper quartile is 104, the result is 6. An unusually high or low price has less influence on this measure than on standard deviation.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'iqr',
  name: 'IQR',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'IQR',
};
