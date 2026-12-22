import {DX as DXClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const DX: IndicatorConfig = {
  chartTitle: 'DX (14)',
  color: '#84cc16',
  createIndicator: () => new DXClass(14),
  description: 'Directional Movement Index',
  details:
    'DX measures the imbalance between upward and downward movement on a scale from 0 to 100. Equal movement in both directions gives 0. Movement entirely in one direction gives 100. ADX smooths these readings over time.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'dx',
  name: 'DX',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'DX',
};
