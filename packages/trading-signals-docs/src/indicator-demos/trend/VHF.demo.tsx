import {VHF as VHFClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const VHF: IndicatorConfig = {
  chartTitle: 'VHF (28)',
  color: '#a855f7',
  createIndicator: () => new VHFClass(28),
  description: 'Vertical Horizontal Filter',
  details:
    'The Vertical Horizontal Filter divides the range of closing prices by the sum of the absolute changes between closes. If the range is $4 and the changes total $10, the result is 0.4. Readings near 1 indicate prices moved mostly in one direction, either up or down.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'vhf',
  name: 'Vertical Horizontal Filter',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'VHF',
};
