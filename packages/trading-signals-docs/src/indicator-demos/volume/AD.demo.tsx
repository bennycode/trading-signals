import {AD as ADClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const AD: IndicatorConfig = {
  chartTitle: 'Accumulation/Distribution',
  color: '#8b5cf6',
  createIndicator: () => new ADClass(),
  description: 'Accumulation/Distribution',
  details:
    'AD keeps a running total of volume weighted by where each candle closes within its range. If a candle trades from 100 to 104 on 1,000 shares, a close at 104 adds 1,000 to AD. A close at 102 leaves it unchanged, and a close at 100 subtracts 1,000.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'ad',
  name: 'AD',
  processData: makeProcessData({
    addInputs: ['close', 'high', 'low', 'volume'],
    alwaysStable: true,
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'AD',
};
