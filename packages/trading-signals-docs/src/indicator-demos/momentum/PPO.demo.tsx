import {PPO as PPOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PPO: IndicatorConfig = {
  chartTitle: 'PPO (12, 26)',
  color: '#06b6d4',
  createIndicator: () => new PPOClass(),
  description: 'Percentage Price Oscillator',
  details:
    'PPO measures the gap between two exponential moving averages as a percentage of the slower average. With the default settings, a 12-period EMA of 102 and a 26-period EMA of 100 give a reading of 2, or 2%.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'ppo',
  name: 'PPO',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'PPO (%)',
};
