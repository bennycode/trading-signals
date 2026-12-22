import {CCI as CCIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CCI: IndicatorConfig = {
  chartTitle: 'CCI (20)',
  color: '#f59e0b',
  createIndicator: () => new CCIClass(20),
  description: 'Commodity Channel Index',
  details:
    "CCI starts with the average of each candle's high, low and close. It measures how far this typical price sits from its 20-period average, accounting for how widely prices usually vary. The default thresholds are 100 and −100.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'cci',
  name: 'CCI',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'CCI',
};
