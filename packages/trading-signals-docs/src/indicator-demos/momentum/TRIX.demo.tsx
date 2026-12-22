import {TRIX as TRIXClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const TRIX: IndicatorConfig = {
  chartTitle: 'TRIX (9)',
  color: '#a855f7',
  createIndicator: () => new TRIXClass(9),
  description: 'Triple Smoothed EMA Rate of Change',
  details:
    'TRIX applies an exponential moving average three times and measures the change from one smoothed value to the next. This implementation divides that change by the latest smoothed value and multiplies by 100. A negative reading means the smoothed price has fallen.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'trix',
  name: 'TRIX',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'TRIX (%)',
};
