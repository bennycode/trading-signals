import {ADXR as ADXRClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ADXR: IndicatorConfig = {
  chartTitle: 'ADXR (14)',
  color: '#f97316',
  createIndicator: () => new ADXRClass(14),
  description: 'Average Directional Movement Index Rating',
  details:
    'ADXR smooths trend strength by averaging two ADX readings. In this example, `ADXR(14)` uses the oldest and newest readings in a window of 14. If those readings are 20 and 30, the result is 25.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'adxr',
  name: 'ADXR',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'ADXR',
};
