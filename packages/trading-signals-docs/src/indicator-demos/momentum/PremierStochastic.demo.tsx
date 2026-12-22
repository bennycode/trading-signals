import {PremierStochastic as PremierStochasticClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PremierStochastic: IndicatorConfig = {
  chartTitle: 'Premier Stochastic (8, 3)',
  color: '#d946ef',
  createIndicator: () => new PremierStochasticClass(),
  description: 'Premier Stochastic Oscillator',
  details:
    "Premier Stochastic tracks where the close falls within the last eight candles' price range. It centers the reading on zero, smooths it twice and scales it between −1 and 1. Sustained closes near the top of the range push it toward 1.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'premier-stochastic',
  name: 'Premier Stochastic',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'PSO',
};
