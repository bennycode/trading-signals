import {LaguerreRSI as LaguerreRSIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const LaguerreRSI: IndicatorConfig = {
  chartTitle: 'Laguerre RSI (0.5)',
  color: '#22d3ee',
  createIndicator: () => new LaguerreRSIClass(),
  description: 'Laguerre Relative Strength Index',
  details:
    'Laguerre RSI compares gains and losses across four stages of a price filter on a scale from 0 to 1. Try `new LaguerreRSI({gamma: 0})` to compare the last four closes directly. Increase `gamma` toward 1 to smooth the line.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'laguerre-rsi',
  name: 'Laguerre RSI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'LRSI',
};
