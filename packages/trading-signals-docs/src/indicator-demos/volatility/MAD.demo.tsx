import {MAD as MADClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const MAD: IndicatorConfig = {
  chartTitle: 'MAD (10)',
  color: '#ef4444',
  createIndicator: () => new MADClass(10),
  description: 'Mean Absolute Deviation',
  details:
    'Mean absolute deviation measures how far values sit from their average. The prices 98, 100, 100, and 102 average 100. Their distances from that average are 2, 0, 0, and 2, so the mean absolute deviation is 1.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'mad',
  name: 'MAD',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'MAD',
};
