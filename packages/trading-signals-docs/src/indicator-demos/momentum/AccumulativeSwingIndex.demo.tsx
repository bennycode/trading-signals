import {AccumulativeSwingIndex as AccumulativeSwingIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const AccumulativeSwingIndex: IndicatorConfig = {
  chartTitle: 'Accumulative Swing Index',
  color: '#2dd4bf',
  createIndicator: () => new AccumulativeSwingIndexClass(),
  description: 'Accumulative Swing Index',
  details:
    "Wilder's Swing Index gives each price move a score based on the change between closes, the high and low, and the two candle bodies. ASI adds those scores over time. Compare its peaks and troughs with the ones on the price chart.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['open', 'high', 'low', 'close']}),
  id: 'asi',
  name: 'ASI',
  processData: makeProcessData({rowInputs: ['open', 'high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'ASI',
};
