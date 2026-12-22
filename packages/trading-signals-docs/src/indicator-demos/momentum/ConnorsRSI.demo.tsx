import {ConnorsRSI as ConnorsRSIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ConnorsRSI: IndicatorConfig = {
  chartTitle: 'ConnorsRSI (3, 2, 100)',
  color: '#0ea5e9',
  createIndicator: () => new ConnorsRSIClass(),
  description: 'Connors RSI',
  details:
    'ConnorsRSI averages a 3-period RSI of closing prices, a 2-period RSI of the current streak of rising or falling closes, and the rank of the latest return. For example, the rank is 80 if the latest return beats 80 of the previous 100 returns.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'connors-rsi',
  name: 'ConnorsRSI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'CRSI',
};
