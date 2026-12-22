import {NVI as NVIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const NVI: IndicatorConfig = {
  chartTitle: 'Negative Volume Index',
  color: '#ef4444',
  createIndicator: () => new NVIClass(),
  description: 'Negative Volume Index',
  details:
    'The Negative Volume Index starts at 1,000. It follows the percentage change in closing price only when volume falls from one candle to the next. If the close rises 2% on lower volume, an index of 1,000 becomes 1,020. If volume stays level or rises, the index stays unchanged.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'nvi',
  name: 'NVI',
  processData: makeProcessData({
    addInputs: ['close', 'high', 'low', 'volume'],
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'NVI',
};
