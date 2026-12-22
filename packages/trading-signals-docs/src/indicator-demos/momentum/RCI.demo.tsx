import {RCI as RCIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const RCI: IndicatorConfig = {
  chartTitle: 'RCI (9)',
  color: '#6366f1',
  createIndicator: () => new RCIClass(9),
  description: 'Rank Correlation Index',
  details:
    'RCI ranks closing prices by time and by price, then compares the two rankings. In this example, nine steadily rising closes give a reading of 100 and nine steadily falling closes give −100. The size of each move makes no difference to the ranking.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'rci',
  name: 'RCI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'RCI',
};
