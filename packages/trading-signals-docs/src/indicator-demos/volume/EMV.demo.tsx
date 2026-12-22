import {EMV as EMVClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const EMV: IndicatorConfig = {
  chartTitle: 'Ease of Movement (14)',
  color: '#3b82f6',
  createIndicator: () => new EMVClass(14),
  description: 'Ease of Movement',
  details:
    "Ease of Movement tracks how far the midpoint between each candle's high and low moves. A wider range or lower volume gives the same move more weight. In this example, a 14-period simple moving average smooths the readings.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'emv',
  name: 'EMV',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'EMV',
};
