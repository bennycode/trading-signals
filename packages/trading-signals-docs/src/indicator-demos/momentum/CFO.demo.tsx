import {CFO as CFOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CFO: IndicatorConfig = {
  chartTitle: 'CFO (14)',
  color: '#0ea5e9',
  createIndicator: () => new CFOClass(14),
  description: 'Chande Forecast Oscillator',
  details:
    'CFO fits a straight line to the previous 14 closes and projects it one candle ahead. If the projection is 98 and the actual close is 100, CFO returns 2. It measures the gap as a percentage of the actual close.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'cfo',
  name: 'CFO',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'CFO',
};
