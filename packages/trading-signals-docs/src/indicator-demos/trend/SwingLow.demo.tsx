import {SwingLookback, SwingLow as SwingLowClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const SwingLow: IndicatorConfig = {
  chartTitle: 'Swing Low (lookback 2)',
  color: '#10b981',
  createIndicator: () => new SwingLowClass({lookback: SwingLookback.BILL_WILLIAMS}),
  description: 'Swing Low Detector',
  details:
    'A swing low is a candle with a lower low than its neighbors on both sides. With a lookback of two, the lows `105, 103, 100, 102, 104` confirm 100 as a swing low only when the fifth candle arrives.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['low', 'close']}),
  id: 'swing-low',
  name: 'SwingLow',
  processData: makeProcessData({addInputs: ['high', 'low'], rowInputs: ['low', 'close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
