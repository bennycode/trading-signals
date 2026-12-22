import {AO as AOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const AO: IndicatorConfig = {
  chartTitle: 'Awesome Oscillator (5,34)',
  color: '#06b6d4',
  createIndicator: () => new AOClass(5, 34),
  description: 'Awesome Oscillator',
  details:
    "AO uses the midpoint between each candle's high and low. In this example, it subtracts the 34-period simple moving average of those midpoints from the 5-period average. A positive value means the shorter average is higher.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'ao',
  name: 'AO',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'AO',
};
