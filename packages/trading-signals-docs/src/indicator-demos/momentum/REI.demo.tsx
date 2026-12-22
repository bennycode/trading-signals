import {REI as REIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const REI: IndicatorConfig = {
  chartTitle: 'Range Expansion Index (5)',
  color: '#a855f7',
  createIndicator: () => new REIClass(5),
  description: 'Range Expansion Index',
  details:
    "REI compares each candle's high and low with those from two candles earlier. It uses earlier highs, lows and closes to filter those changes. Positive values mean upward moves outweigh downward ones after filtering.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'rei',
  name: 'REI',
  processData: makeProcessData({addInputs: ['high', 'low', 'close', 'open'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'REI',
};
