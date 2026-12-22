import {KVO as KVOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const KVO: IndicatorConfig = {
  chartTitle: 'Klinger Volume Oscillator (34, 55)',
  color: '#f59e0b',
  createIndicator: () => new KVOClass(),
  description: 'Klinger Volume Oscillator',
  details:
    "The Klinger Volume Oscillator assigns a direction to volume by tracking changes in the sum of each candle's high, low, and close. It adjusts that volume using recent trading ranges to calculate volume force. By default, the result is the 34-period exponential moving average of that force minus the 55-period average.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'kvo',
  name: 'KVO',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'KVO',
};
