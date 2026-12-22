import {TR as TRClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const TR: IndicatorConfig = {
  chartTitle: 'True Range',
  color: '#ec4899',
  createIndicator: () => new TRClass(),
  description: 'True Range',
  details:
    "True Range extends the distance between a candle's high and low to include the previous close. If the previous close was 100 and the next candle trades between 104 and 105, its range is 1 but its true range is 5.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'tr',
  name: 'TR',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'TR',
};
