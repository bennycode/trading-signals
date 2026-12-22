import {RelativeVolatilityIndex as RelativeVolatilityIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const RelativeVolatilityIndex: IndicatorConfig = {
  chartTitle: 'RVI (14, 10)',
  color: '#eab308',
  createIndicator: () => new RelativeVolatilityIndexClass(),
  description: 'Relative Volatility Index',
  details:
    'The Relative Volatility Index separates the standard deviation of recent closes into two groups based on whether the latest close rose or fell. It smooths each group and reports the share associated with rising closes. A reading of 60 means that share is 60%.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'rvi',
  name: 'RVI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'RVI',
};
