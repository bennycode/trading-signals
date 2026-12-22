import {FisherTransform as FisherTransformClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const FisherTransform: IndicatorConfig = {
  chartTitle: 'Fisher Transform (10)',
  color: '#f59e0b',
  createIndicator: () => new FisherTransformClass(10),
  description: 'Fisher Transform',
  details:
    "The Fisher Transform tracks the midpoint between each candle's high and low. It compares the latest midpoint with the range of the last ten midpoints and amplifies changes near the extremes. Use the previous reading as a signal line.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'fisher',
  name: 'Fisher Transform',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'Fisher',
};
