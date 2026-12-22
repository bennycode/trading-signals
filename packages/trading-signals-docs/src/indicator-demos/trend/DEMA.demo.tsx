import {DEMA as DEMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const DEMA: IndicatorConfig = {
  chartTitle: 'DEMA (5)',
  color: '#ec4899',
  createIndicator: () => new DEMAClass(5),
  description: 'Double Exponential Moving Average',
  details:
    'DEMA combines two exponential moving averages. It calculates an EMA of the closing prices, smooths that EMA a second time, then subtracts the second average from twice the first to reduce lag.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'dema',
  name: 'DEMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
