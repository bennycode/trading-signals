import {DPO as DPOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const DPO: IndicatorConfig = {
  chartTitle: 'DPO (20)',
  color: '#f472b6',
  createIndicator: () => new DPOClass(20),
  description: 'Detrended Price Oscillator',
  details:
    'DPO compares an earlier close with the current simple moving average. In this example, it subtracts the average of the last 20 closes from the close 11 candles ago. Use that earlier candle when comparing the reading with the price chart.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'dpo',
  name: 'DPO',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'DPO',
};
