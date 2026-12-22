import {VIDYA as VIDYAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const VIDYA: IndicatorConfig = {
  chartTitle: 'VIDYA (10)',
  color: '#6366f1',
  createIndicator: () => new VIDYAClass(10),
  description: 'Variable Index Dynamic Average',
  details:
    'VIDYA adjusts an exponential moving average using the Chande Momentum Oscillator (CMO). When the CMO is zero, the average stays unchanged. At either +100 or −100, the latest price gets the same weight as in an EMA of the same length.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'vidya',
  name: 'VIDYA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
