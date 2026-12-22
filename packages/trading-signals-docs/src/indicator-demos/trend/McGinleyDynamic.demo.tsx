import {McGinleyDynamic as McGinleyDynamicClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const McGinleyDynamic: IndicatorConfig = {
  chartTitle: 'McGinley Dynamic (14)',
  color: '#f59e0b',
  createIndicator: () => new McGinleyDynamicClass(14),
  description: 'McGinley Dynamic',
  details:
    'The McGinley Dynamic adjusts its speed by comparing the latest price with the previous average. For example, if the average is 100, a drop to 95 changes the line more than a rise to 105.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'mcginley-dynamic',
  name: 'MD',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
