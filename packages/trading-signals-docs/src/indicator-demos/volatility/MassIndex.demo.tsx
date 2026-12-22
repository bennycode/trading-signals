import {MassIndex as MassIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const MassIndex: IndicatorConfig = {
  chartTitle: 'Mass Index (25)',
  color: '#f43f5e',
  createIndicator: () => new MassIndexClass(25),
  description: 'Mass Index',
  details:
    "The Mass Index uses two exponential moving averages to track changes in the range between each candle's high and low. It smooths the range once, smooths that average again, then divides the first average by the second. In this example, a constant range gives a reading of 25 because the indicator adds up 25 ratios of 1.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'mass-index',
  name: 'Mass Index',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'Mass Index',
};
