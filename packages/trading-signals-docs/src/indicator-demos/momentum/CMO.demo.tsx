import {CMO as CMOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CMO: IndicatorConfig = {
  chartTitle: 'CMO (14)',
  color: '#84cc16',
  createIndicator: () => new CMOClass(14),
  description: 'Chande Momentum Oscillator',
  details:
    'CMO compares the total gains and losses over the last 14 price changes. If gains and losses balance, you get 0. If gains are three times the losses, you get 50 on a scale from −100 to 100.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'cmo',
  name: 'CMO',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'CMO',
};
