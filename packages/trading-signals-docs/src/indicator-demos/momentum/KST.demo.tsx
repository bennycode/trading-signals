import {KST as KSTClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const KST: IndicatorConfig = {
  chartTitle: 'KST (10, 15, 20, 30)',
  color: '#e11d48',
  createIndicator: () => new KSTClass(),
  description: 'Know Sure Thing',
  details:
    'KST combines smoothed price changes over 10, 15, 20 and 30 periods. The 30-period change gets four times the weight of the 10-period change, so the combined reading can be positive even when the shortest one is negative.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'kst',
  name: 'KST',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'KST',
};
