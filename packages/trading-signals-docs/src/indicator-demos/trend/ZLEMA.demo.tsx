import {ZLEMA as ZLEMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ZLEMA: IndicatorConfig = {
  chartTitle: 'ZLEMA (5)',
  color: '#6366f1',
  createIndicator: () => new ZLEMAClass(5),
  description: 'Zero-Lag Exponential Moving Average',
  details:
    'ZLEMA adjusts each price before applying exponential smoothing. In this example, `ZLEMA(5)` adds the change over two candles to the latest close. If the close rose from 100 to 103, the average uses 106 for that update.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'zlema',
  name: 'ZLEMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
