import {GAPO as GAPOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const GAPO: IndicatorConfig = {
  chartTitle: 'GAPO (14)',
  color: '#84cc16',
  createIndicator: () => new GAPOClass(14),
  description: 'Gopalakrishnan Range Index',
  details:
    'The Gopalakrishnan Range Index measures the distance between the highest high and lowest low on a logarithmic scale. With a 14-candle window, a price range of 14 gives a reading of 1. The same range gives the same reading whether prices rose or fell.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'gapo',
  name: 'Gopalakrishnan Range Index',
  processData: makeProcessData({rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'GAPO',
};
