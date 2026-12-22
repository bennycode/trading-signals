import {WSMA as WSMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const WSMA: IndicatorConfig = {
  chartTitle: 'WSMA (5)',
  color: '#06b6d4',
  createIndicator: () => new WSMAClass(5),
  description: "Wilder's Smoothed Moving Average",
  details:
    "Wilder's smoothed moving average starts with a simple moving average. In this example, `WSMA(5)` averages the first five closes, then gives each new close 20% of the weight and the previous average 80%.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'wsma',
  name: 'WSMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
