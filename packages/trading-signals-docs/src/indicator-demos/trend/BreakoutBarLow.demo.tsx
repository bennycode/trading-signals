import {BreakoutBarLow as BreakoutBarLowClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const BreakoutBarLow: IndicatorConfig = {
  chartTitle: 'Breakout-Bar Low (20)',
  color: '#f59e0b',
  createIndicator: () => new BreakoutBarLowClass({lookback: 20}),
  description: 'Breakout-Bar Low',
  details:
    "A breakout occurs when a candle's high exceeds every high in the lookback window. In this example, the indicator checks the previous 20 candles and returns the breakout candle's low. An equal high does not count.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'breakout-bar-low',
  name: 'BreakoutBarLow',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'Price',
};
