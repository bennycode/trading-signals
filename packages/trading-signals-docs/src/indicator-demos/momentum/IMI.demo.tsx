import {IMI as IMIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const IMI: IndicatorConfig = {
  chartTitle: 'IMI (14)',
  color: '#c026d3',
  createIndicator: () => new IMIClass(),
  description: 'Intraday Momentum Index',
  details:
    "IMI measures each candle's change from open to close. It adds the gains and losses separately over 14 candles and reports the gains as a percentage of the total movement. A reading of 75 means gains account for three quarters of that movement.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['open', 'high', 'low', 'close']}),
  id: 'imi',
  name: 'IMI',
  processData: makeProcessData({rowInputs: ['open', 'high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'IMI',
};
