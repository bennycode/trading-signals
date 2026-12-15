import {indicatorExample} from '../../utils/indicatorExample';
import {PVT as PVTClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PVT: IndicatorConfig = {
  chartTitle: 'Price Volume Trend',
  color: '#10b981',
  createIndicator: indicatorExample(PVTClass),
  description: 'Price Volume Trend',
  details:
    'Cumulative indicator that adds a proportional amount of volume based on percentage price change. More sensitive than OBV because it weights volume by price change rather than adding full volume.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'pvt',
  name: 'PVT',
  processData: makeProcessData({
    alwaysStable: true,
    rowInputs: ['close', 'volume'],
  }),
  type: 'single',
  yAxisLabel: 'PVT',
};
