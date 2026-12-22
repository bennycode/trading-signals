import {FRAMA as FRAMAClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const FRAMA: IndicatorConfig = {
  chartTitle: 'FRAMA (16)',
  color: '#0ea5e9',
  createIndicator: () => new FRAMAClass(16),
  description: 'Fractal Adaptive Moving Average',
  details:
    'FRAMA changes the weight of the latest close based on how much the price ranges overlap. In this example, it compares two eight-candle ranges with the range of all 16 closes. When prices rise or fall steadily, the average follows them closely. When both halves cover the same range, the average changes more slowly.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'frama',
  name: 'FRAMA',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
