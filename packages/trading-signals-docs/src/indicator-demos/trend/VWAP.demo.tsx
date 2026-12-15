import {indicatorExample} from '../../utils/indicatorExample';
import {VWAP as VWAPClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const VWAP: IndicatorConfig = {
  chartTitle: 'VWAP',
  color: '#ef4444',
  createIndicator: indicatorExample(VWAPClass),
  description: 'Volume Weighted Average Price',
  details:
    'Calculates the average price weighted by volume. Used to assess whether trades are being executed at favorable prices.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'vwap',
  name: 'VWAP',
  processData: makeProcessData({
    alwaysStable: true,
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'Price',
};
