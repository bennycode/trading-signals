import {WAD as WADClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const WAD: IndicatorConfig = {
  chartTitle: 'Williams Accumulation/Distribution',
  color: '#f97316',
  createIndicator: () => new WADClass(),
  description: 'Williams Accumulation/Distribution',
  details:
    'Williams Accumulation/Distribution uses price alone. On a rising close, it measures the gain from the lower of the current low and the previous close. If the previous close was 100 and the next candle trades from 102 to 105 and closes at 104, the line rises by 4. On a falling close, it measures the drop from the higher of the current high and the previous close.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'wad',
  name: 'WAD',
  processData: makeProcessData({
    addInputs: ['close', 'high', 'low'],
    rowInputs: ['close'],
  }),
  type: 'single',
  yAxisLabel: 'WAD',
};
