import {TSI as TSIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const TSI: IndicatorConfig = {
  chartTitle: 'TSI (25, 13)',
  color: '#d946ef',
  createIndicator: () => new TSIClass(),
  description: 'True Strength Index',
  details:
    'TSI smooths the price changes between consecutive closes and divides them by the equally smoothed size of those changes. A steady rise pushes the reading toward 100 and a steady fall toward −100. Alternating gains and losses of similar size tend to cancel out.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'tsi',
  name: 'TSI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'TSI',
};
