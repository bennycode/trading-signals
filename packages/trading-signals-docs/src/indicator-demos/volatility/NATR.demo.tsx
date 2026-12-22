import {NATR as NATRClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const NATR: IndicatorConfig = {
  chartTitle: 'NATR (14)',
  color: '#38bdf8',
  createIndicator: () => new NATRClass(14),
  description: 'Normalized Average True Range',
  details:
    'Normalized Average True Range expresses ATR as a percentage of the closing price. An ATR of 5 gives a reading of 10 for a stock priced at 50 and a reading of 1 for a stock priced at 500. This lets you compare price swings across stocks.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'natr',
  name: 'NATR',
  processData: makeProcessData({addInputs: ['close', 'high', 'low'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'NATR (%)',
};
