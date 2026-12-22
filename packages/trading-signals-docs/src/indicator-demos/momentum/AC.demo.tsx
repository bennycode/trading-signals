import {AC as ACClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const AC: IndicatorConfig = {
  chartTitle: 'Accelerator Oscillator (5,34,5)',
  color: '#6366f1',
  createIndicator: () => new ACClass(5, 34, 5),
  description: 'Accelerator Oscillator',
  details:
    'AC compares the [Awesome Oscillator](/indicators/momentum/ao) with its own moving average. In this example, a positive reading means the latest AO value is above its five-period average, even if AO itself is still negative.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'ac',
  name: 'AC',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'AC',
};
