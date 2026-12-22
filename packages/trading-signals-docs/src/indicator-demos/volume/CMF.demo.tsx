import {CMF as CMFClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CMF: IndicatorConfig = {
  chartTitle: 'Chaikin Money Flow (20)',
  color: '#ec4899',
  createIndicator: () => new CMFClass(20),
  description: 'Chaikin Money Flow',
  details:
    'Chaikin Money Flow measures where candles close within their ranges and gives more weight to candles with higher volume. The result ranges from -1 to 1. If every candle closes halfway between its high and low, the result is 0.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'cmf',
  name: 'CMF',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'CMF',
};
