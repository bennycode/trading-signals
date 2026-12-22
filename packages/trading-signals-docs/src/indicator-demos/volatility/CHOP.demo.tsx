import {CHOP as CHOPClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CHOP: IndicatorConfig = {
  chartTitle: 'CHOP (14)',
  color: '#0ea5e9',
  createIndicator: () => new CHOPClass(14),
  description: 'Choppiness Index',
  details:
    "The Choppiness Index compares the sum of the candles' true ranges with the total price range over the same period. Readings near 100 indicate that the ranges overlap heavily or prices stayed flat. Readings near 0 indicate a more direct move, whether prices rose or fell.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'chop',
  name: 'Choppiness Index',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'CHOP',
};
