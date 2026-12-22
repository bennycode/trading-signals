import {ADX as ADXClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ADX: IndicatorConfig = {
  chartTitle: 'ADX (14)',
  color: '#a855f7',
  createIndicator: () => new ADXClass(14),
  description: 'Average Directional Index',
  details:
    'ADX smooths the Directional Movement Index (DX) to measure trend strength. A rising ADX can accompany either a rally or a decline. Compare `adx.pdi` and `adx.mdi` to see which direction is stronger.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'adx',
  name: 'ADX',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'ADX',
};
