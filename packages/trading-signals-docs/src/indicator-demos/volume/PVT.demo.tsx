import {PVT as PVTClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PVT: IndicatorConfig = {
  chartTitle: 'Price Volume Trend',
  color: '#10b981',
  createIndicator: () => new PVTClass(),
  description: 'Price Volume Trend',
  details:
    'Price Volume Trend keeps a running total of volume weighted by the change in closing price. A 2% rise on 1,000 shares adds 20 to the total. A 2% drop on the same volume subtracts 20.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'pvt',
  name: 'PVT',
  processData: makeProcessData({
    addInputs: ['close', 'high', 'low', 'volume'],
    alwaysStable: true,
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'PVT',
};
