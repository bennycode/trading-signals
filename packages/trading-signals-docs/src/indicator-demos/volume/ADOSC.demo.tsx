import {ADOSC as ADOSCClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ADOSC: IndicatorConfig = {
  chartTitle: 'Chaikin Oscillator (3, 10)',
  color: '#6366f1',
  createIndicator: () => new ADOSCClass(),
  description: 'Chaikin Oscillator',
  details:
    'The Chaikin Oscillator compares two exponential moving averages of the Accumulation/Distribution line. By default, it subtracts the 10-period average from the 3-period average. A positive reading means the shorter average is higher.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'adosc',
  name: 'ADOSC',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'ADOSC',
};
