import {SuperSmoother as SuperSmootherClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const SuperSmoother: IndicatorConfig = {
  chartTitle: 'SuperSmoother (10)',
  color: '#38bdf8',
  createIndicator: () => new SuperSmootherClass(10),
  description: 'SuperSmoother Filter',
  details:
    'The SuperSmoother reduces short-term price fluctuations. After the first two closes, each update combines the average of the two latest closes with the two previous filter values. The interval controls how much the line smooths the price changes.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'supersmoother',
  name: 'SuperSmoother',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
