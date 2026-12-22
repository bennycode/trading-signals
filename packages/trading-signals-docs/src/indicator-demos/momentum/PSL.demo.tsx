import {PSL as PSLClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PSL: IndicatorConfig = {
  chartTitle: 'PSL (12)',
  color: '#65a30d',
  createIndicator: () => new PSLClass(),
  description: 'Psychological Line',
  details:
    'PSL counts how often a candle closes higher than the previous one. If 9 of the last 12 closes rose, PSL returns 75. A one-cent rise counts just as much as a one-dollar rise.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'psl',
  name: 'PSL',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'PSL',
};
