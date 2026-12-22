import {ZigZag as ZigZagClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ZigZag: IndicatorConfig = {
  chartTitle: 'ZigZag (5% deviation)',
  color: '#f43f5e',
  createIndicator: () => new ZigZagClass({deviation: 5}),
  description: 'ZigZag Indicator',
  details:
    'ZigZag tracks highs and lows and reports a turning point when the price reverses far enough. For example, after a rise from 100 to 110, a 5% deviation puts the reversal threshold at 109.50. If the next candle makes no new high and falls below 109.50, the indicator returns the earlier peak of 110.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'zigzag',
  name: 'ZigZag',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'Price',
};
