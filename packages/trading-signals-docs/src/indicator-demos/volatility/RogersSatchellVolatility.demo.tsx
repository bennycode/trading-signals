import {RogersSatchellVolatility as RogersSatchellVolatilityClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const RogersSatchellVolatility: IndicatorConfig = {
  chartTitle: 'Rogers-Satchell Volatility (14)',
  color: '#d946ef',
  createIndicator: () => new RogersSatchellVolatilityClass(14),
  description: 'Rogers-Satchell Volatility',
  details:
    "Rogers-Satchell Volatility uses each candle's open, high, low, and close. A candle that opens at its low of 100 and closes at its high of 104 contributes zero to the variance estimate. With the same open and close, a dip to 98 or a rise to 106 increases the estimate.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['open', 'high', 'low', 'close']}),
  id: 'rogers-satchell',
  name: 'Rogers-Satchell Volatility',
  processData: makeProcessData({rowInputs: ['open', 'high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'RSV',
};
