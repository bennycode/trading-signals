import {UlcerIndex as UlcerIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const UlcerIndex: IndicatorConfig = {
  chartTitle: 'Ulcer Index (14)',
  color: '#a855f7',
  createIndicator: () => new UlcerIndexClass(14),
  description: 'Ulcer Index',
  details:
    'The Ulcer Index tracks how far each close falls below the highest close seen so far in the window. It squares those percentage declines, averages them, and takes the square root. This gives more weight to deep declines and counts every candle spent below a peak.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'ulcer-index',
  name: 'Ulcer Index',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'UI',
};
