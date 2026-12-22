import {ER as ERClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ER: IndicatorConfig = {
  chartTitle: 'Range Efficiency (14)',
  color: '#f59e0b',
  createIndicator: () => new ERClass(14),
  description: 'Range Efficiency',
  details:
    'ER measures how much of a price range separates the first and last closes. If those closes differ by 3 and the full high-to-low range is 6, ER returns 0.5. You get the same value whether the price rose or fell.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'er',
  name: 'ER',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'ER',
};
