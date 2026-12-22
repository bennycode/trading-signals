import {HigherLowTrail as HigherLowTrailClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const HigherLowTrail: IndicatorConfig = {
  chartTitle: 'Higher-Low Trail (lookback 1)',
  color: '#84cc16',
  createIndicator: () => new HigherLowTrailClass({lookback: 1}),
  description: 'Higher-Low Trailing Stop',
  details:
    'With a lookback of one candle, a low of 98 followed by a low of 100 confirms 98 as a possible stop. By default, `HigherLowTrail` only reports a new level if it exceeds the last one.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['low', 'close']}),
  id: 'higher-low-trail',
  name: 'HigherLowTrail',
  processData: makeProcessData({addInputs: ['high', 'low'], rowInputs: ['low', 'close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
