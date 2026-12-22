import {CG as CGClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CG: IndicatorConfig = {
  chartTitle: 'Center of Gravity (10,10)',
  color: '#f97316',
  createIndicator: () => new CGClass(10, 10),
  description: 'Center of Gravity',
  details:
    'CG numbers the candles from oldest to newest and averages their positions, using each closing price as its weight. In this ten-candle example, ten equal positive closes give a reading of 5.5. Higher prices near the end of the window pull the reading up.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'cg',
  name: 'CG',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'CG',
};
