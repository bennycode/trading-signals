import {ZScore as ZScoreClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ZScore: IndicatorConfig = {
  chartTitle: 'ZSCORE (20)',
  color: '#0ea5e9',
  createIndicator: () => new ZScoreClass(20),
  description: 'Z-Score',
  details:
    'A Z-score tells you how many standard deviations the latest value sits above or below the average, including that value in the calculation. If the average is 100 and the standard deviation is 2, a close of 96 gives a score of -2.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'zscore',
  name: 'ZSCORE',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Z-Score',
};
