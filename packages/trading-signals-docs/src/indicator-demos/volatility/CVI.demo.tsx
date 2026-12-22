import {CVI as CVIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CVI: IndicatorConfig = {
  chartTitle: 'Chaikin Volatility (10)',
  color: '#0ea5e9',
  createIndicator: () => new CVIClass(10),
  description: 'Chaikin Volatility',
  details:
    "Chaikin Volatility measures how much the smoothed range between each candle's high and low has changed. In this example, a reading of 25 means the range's exponential moving average is 25% larger than it was 10 candles ago.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'cvi',
  name: 'Chaikin Volatility',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'CVI',
};
