import {DeMarker as DeMarkerClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const DeMarker: IndicatorConfig = {
  chartTitle: 'DeMarker (14)',
  color: '#f43f5e',
  createIndicator: () => new DeMarkerClass(),
  description: 'DeMarker Indicator',
  details:
    'DeMarker compares increases in candle highs with decreases in candle lows over 14 periods. A reading near 1 means higher highs account for most of the movement. If highs never rise and lows never fall, the indicator returns 0.5.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low']}),
  id: 'demarker',
  name: 'DeMarker',
  processData: makeProcessData({addInputs: ['high', 'low'], rowInputs: ['high', 'low']}),
  type: 'single',
  yAxisLabel: 'DeM',
};
