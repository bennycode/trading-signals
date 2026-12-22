import {ROC as ROCClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ROC: IndicatorConfig = {
  chartTitle: 'ROC (9)',
  color: '#10b981',
  createIndicator: () => new ROCClass(9),
  description: 'Rate of Change',
  details:
    'ROC returns the price change as a fraction of the earlier price. A reading of 0.05 means the price rose 5%.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'roc',
  name: 'ROC',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'ROC (ratio)',
};
