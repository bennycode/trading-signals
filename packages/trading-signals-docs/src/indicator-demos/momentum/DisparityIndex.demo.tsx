import {DisparityIndex as DisparityIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const DisparityIndex: IndicatorConfig = {
  chartTitle: 'Disparity Index (14)',
  color: '#fb923c',
  createIndicator: () => new DisparityIndexClass(14),
  description: 'Disparity Index',
  details:
    'The Disparity Index measures the gap between the latest close and its moving average as a percentage of that average. If the 14-period average is 100 and the close is 103, the index reads 3.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'disparity-index',
  name: 'DI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'DI',
};
