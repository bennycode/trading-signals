import {PGO as PGOClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PGO: IndicatorConfig = {
  chartTitle: 'PGO (14)',
  color: '#0ea5e9',
  createIndicator: () => new PGOClass(),
  description: 'Pretty Good Oscillator',
  details:
    'PGO divides the gap between the close and its simple moving average by a smoothed [ATR](/indicators/volatility/atr). If the close is 106, the moving average is 100 and the smoothed ATR is 2, PGO returns 3.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'pgo',
  name: 'PGO',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'PGO',
};
