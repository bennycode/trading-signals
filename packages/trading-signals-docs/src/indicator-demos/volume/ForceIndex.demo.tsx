import {ForceIndex as ForceIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ForceIndex: IndicatorConfig = {
  chartTitle: 'Force Index (13)',
  color: '#0ea5e9',
  createIndicator: () => new ForceIndexClass(),
  description: 'Force Index',
  details:
    'The Force Index multiplies the change in closing price by the latest volume. A rise from 100 to 102 on 500 shares contributes 1,000 before smoothing. By default, the indicator smooths these values with a 13-period exponential moving average.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'force-index',
  name: 'ForceIndex',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'FI',
};
