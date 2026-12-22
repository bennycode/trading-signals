import {BOP as BOPClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const BOP: IndicatorConfig = {
  chartTitle: 'Balance of Power',
  color: '#eab308',
  createIndicator: () => new BOPClass(),
  description: 'Balance of Power',
  details:
    "BOP divides the change from open to close by the candle's high-to-low range. A candle that opens at its low and closes at its high scores 1. If it opens and closes at the same price, it scores 0.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['open', 'high', 'low', 'close']}),
  id: 'bop',
  name: 'BOP',
  processData: makeProcessData({rowInputs: ['open', 'high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'BOP',
};
