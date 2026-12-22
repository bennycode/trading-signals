import {UltimateOscillator as UltimateOscillatorClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const UltimateOscillator: IndicatorConfig = {
  chartTitle: 'Ultimate Oscillator (7, 14, 28)',
  color: '#f43f5e',
  createIndicator: () => new UltimateOscillatorClass(),
  description: 'Ultimate Oscillator',
  details:
    'The Ultimate Oscillator compares buying pressure with the true range over 7, 14 and 28 candles. It gives the shortest period four times the weight of the longest and the middle period twice the weight. The result ranges from 0 to 100.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'ultosc',
  name: 'ULTOSC',
  processData: makeProcessData({addInputs: ['close', 'high', 'low'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'ULTOSC',
};
