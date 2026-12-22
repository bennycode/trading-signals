import {PercentB as PercentBClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PercentB: IndicatorConfig = {
  chartTitle: '%B (20, 2)',
  color: '#06b6d4',
  createIndicator: () => new PercentBClass({deviationMultiplier: 2, interval: 20}),
  description: 'Bollinger Bands %B',
  details:
    'Bollinger Bands %B tells you where the close sits relative to the bands. A reading of 0 puts the close on the lower band, 0.5 on the middle band, and 1 on the upper band. A close outside the bands gives a value below 0 or above 1.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'percent-b',
  name: '%B',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: '%B',
};
