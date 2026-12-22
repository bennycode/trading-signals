import {SwingHigh as SwingHighClass, SwingLookback} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const SwingHigh: IndicatorConfig = {
  chartTitle: 'Swing High (lookback 2)',
  color: '#ef4444',
  createIndicator: () => new SwingHighClass({lookback: SwingLookback.BILL_WILLIAMS}),
  description: 'Swing High Detector',
  details:
    'A swing high is a candle with a higher high than its neighbors on both sides. With a lookback of two, the highs `100, 102, 105, 103, 101` confirm 105 as a swing high only when the fifth candle arrives.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'close']}),
  id: 'swing-high',
  name: 'SwingHigh',
  processData: makeProcessData({addInputs: ['high', 'low'], rowInputs: ['high', 'close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
