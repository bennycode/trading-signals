import {APO as APOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const APO: IndicatorConfig = {
  chartTitle: 'APO (12, 26)',
  color: '#0ea5e9',
  createIndicator: () => new APOClass(),
  description: 'Absolute Price Oscillator',
  details:
    'APO measures the gap between two exponential moving averages in price units. With the default settings, a reading of 2 means the 12-period EMA is two price units above the 26-period EMA. Use [PPO](/indicators/momentum/ppo) for the same gap as a percentage.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'apo',
  name: 'APO',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'APO',
};
