import {SMA15 as SMA15Class} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const SMA15: IndicatorConfig = {
  chartTitle: "Spencer's 15-Point MA",
  color: '#14b8a6',
  createIndicator: () => new SMA15Class(15),
  description: "Spencer's 15-Point Moving Average",
  details:
    "Spencer's moving average applies 15 fixed weights to the last 15 prices. The middle price has the most weight, and the three prices at either end have negative weights. This lets the result fall outside the range of the input prices.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'sma15',
  name: 'SMA15',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
