import {StochasticRSI as StochasticRSIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const StochasticRSI: IndicatorConfig = {
  chartTitle: 'Stochastic RSI (14)',
  color: '#ef4444',
  createIndicator: () => new StochasticRSIClass(14),
  description: 'Stochastic RSI',
  details:
    'StochRSI shows where the latest [RSI](/indicators/momentum/rsi) falls within its recent range. If RSI ranges from 40 to 60 and the latest reading is 55, StochRSI returns 0.75. If all RSI values in the window are identical, this implementation returns 100.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'stochrsi',
  name: 'StochRSI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'StochRSI',
};
