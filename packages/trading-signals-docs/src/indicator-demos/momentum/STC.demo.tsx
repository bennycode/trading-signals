import {STC as STCClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const STC: IndicatorConfig = {
  chartTitle: 'STC (23, 50, 10)',
  color: '#2dd4bf',
  createIndicator: () => new STCClass(),
  description: 'Schaff Trend Cycle',
  details:
    'STC measures where the gap between two exponential moving averages sits within its recent range. It repeats that calculation on the smoothed result to produce a value from 0 to 100. The default thresholds are 75 and 25.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'stc',
  name: 'STC',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'STC',
};
