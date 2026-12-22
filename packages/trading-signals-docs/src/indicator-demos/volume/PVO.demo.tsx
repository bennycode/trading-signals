import {PVO as PVOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PVO: IndicatorConfig = {
  chartTitle: 'PVO (12, 26)',
  color: '#14b8a6',
  createIndicator: () => new PVOClass(),
  description: 'Percentage Volume Oscillator',
  details:
    'The Percentage Volume Oscillator compares short and long exponential moving averages of volume. If the short average is 1,200 shares and the long average is 1,000, the result is 20. That means the short average is 20% higher.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['volume']}),
  id: 'pvo',
  name: 'PVO',
  processData: makeProcessData({rowInputs: ['volume']}),
  type: 'single',
  yAxisLabel: 'PVO (%)',
};
