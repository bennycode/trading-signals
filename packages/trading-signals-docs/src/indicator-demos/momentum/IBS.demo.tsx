import {IBS as IBSClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const IBS: IndicatorConfig = {
  chartTitle: 'Internal Bar Strength',
  color: '#fb7185',
  createIndicator: () => new IBSClass(),
  description: 'Internal Bar Strength',
  details:
    'IBS tells you where the price closed within a single candle. A close at the low gives 0, a close at the high gives 1 and a close halfway between them gives 0.5. If the high and low are equal, IBS also returns 0.5.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'ibs',
  name: 'IBS',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'IBS',
};
