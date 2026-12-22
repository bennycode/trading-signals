import {DerivativeOscillator as DerivativeOscillatorClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const DerivativeOscillator: IndicatorConfig = {
  chartTitle: 'Derivative Oscillator (14, 5, 3, 9)',
  color: '#e879f9',
  createIndicator: () => new DerivativeOscillatorClass(),
  description: 'Derivative Oscillator',
  details:
    'The Derivative Oscillator smooths [RSI](/indicators/momentum/rsi) with two exponential moving averages, then subtracts a simple moving average of the smoothed RSI. A positive bar means the smoothed RSI is above its recent average.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'derivative-oscillator',
  name: 'DOSC',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'DOSC',
};
