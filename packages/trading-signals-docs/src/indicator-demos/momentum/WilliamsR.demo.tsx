import {WilliamsR as WilliamsRClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const WilliamsR: IndicatorConfig = {
  chartTitle: 'Williams %R (14)',
  color: '#22d3ee',
  createIndicator: () => new WilliamsRClass(14),
  description: 'Williams Percent Range',
  details:
    "Williams %R shows where the latest close sits in the last 14 candles' price range. A close at the high gives 0, a close at the low gives −100 and a close halfway between them gives −50.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'willr',
  name: 'Williams %R',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'Williams %R',
};
