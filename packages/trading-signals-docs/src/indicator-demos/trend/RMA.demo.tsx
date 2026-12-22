import {RMA as RMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const RMA: IndicatorConfig = {
  chartTitle: 'RMA (5)',
  color: '#f59e0b',
  createIndicator: () => new RMAClass(5),
  description: 'Relative Moving Average',
  details:
    "Wilder's moving average starts with the first price and gives each new price a weight of `1 / interval`. In this example, `RMA(5)` gives the latest close 20% of the weight and the previous average 80%.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'rma',
  name: 'RMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
