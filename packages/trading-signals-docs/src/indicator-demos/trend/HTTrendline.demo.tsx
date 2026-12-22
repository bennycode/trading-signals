import {HTTrendline as HTTrendlineClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const HTTrendline: IndicatorConfig = {
  chartTitle: 'HT Trendline',
  color: '#14b8a6',
  createIndicator: () => new HTTrendlineClass(),
  description: 'Hilbert Transform Instantaneous Trendline',
  details:
    'The HT Trendline uses a Hilbert transform to estimate how many candles make up a price cycle. It averages the closes over that many candles, then smooths the last four averages. The window changes as the estimated cycle length changes.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'ht-trendline',
  name: 'HT Trendline',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
