import {PVI as PVIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PVI: IndicatorConfig = {
  chartTitle: 'Positive Volume Index',
  color: '#84cc16',
  createIndicator: () => new PVIClass(),
  description: 'Positive Volume Index',
  details:
    'The Positive Volume Index starts at 1,000. It follows the percentage change in closing price only when volume rises from one candle to the next. A 2% price drop on higher volume takes the index from 1,000 to 980. If volume stays level or falls, the index stays unchanged.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'pvi',
  name: 'PVI',
  processData: makeProcessData({
    addInputs: ['close', 'high', 'low', 'volume'],
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'PVI',
};
