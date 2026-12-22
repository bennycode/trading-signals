import {KAMA as KAMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const KAMA: IndicatorConfig = {
  chartTitle: 'KAMA (10)',
  color: '#f97316',
  createIndicator: () => new KAMAClass(10),
  description: "Kaufman's Adaptive Moving Average",
  details:
    'KAMA gives the latest close more weight when prices move consistently in one direction. For example, if the last ten price changes total $10 in absolute terms but the price ends only $2 higher, the efficiency ratio is `2 / 10 = 0.2`. A steady $10 rise gives a ratio of 1.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'kama',
  name: 'KAMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
