import {OBV as OBVClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const OBV: IndicatorConfig = {
  chartTitle: 'On-Balance Volume (5)',
  color: '#14b8a6',
  createIndicator: () => new OBVClass(5),
  description: 'On-Balance Volume',
  details:
    "OBV keeps a running total of volume. Starting with the fifth candle in this example, it adds the candle's volume when the close rises, subtracts it when the close falls and leaves the total unchanged when the close stays the same.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'obv',
  name: 'OBV',
  processData: makeProcessData({alwaysStable: true, rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'OBV',
};
