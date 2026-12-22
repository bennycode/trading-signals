import {ALMA as ALMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ALMA: IndicatorConfig = {
  chartTitle: 'ALMA (9)',
  color: '#6366f1',
  createIndicator: () => new ALMAClass(9),
  description: 'Arnaud Legoux Moving Average',
  details:
    'ALMA uses a bell curve to weight closing prices. The `offset` moves the peak along the window, and a larger `sigma` narrows the curve. With the defaults in `ALMA(9)`, the second-newest close gets the most weight.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'alma',
  name: 'ALMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
