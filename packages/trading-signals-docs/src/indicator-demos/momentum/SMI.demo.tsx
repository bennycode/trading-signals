import {SMI as SMIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const SMI: IndicatorConfig = {
  chartTitle: 'SMI (10, 3, 3)',
  color: '#0891b2',
  createIndicator: () => new SMIClass(),
  description: 'Stochastic Momentum Index',
  details:
    'SMI tracks how far each close sits above or below the midpoint of the recent price range. It smooths both the distance and the range to give a value between −100 and 100. Closes near the top of the range push the reading toward 100.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'smi',
  name: 'SMI',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'SMI',
};
