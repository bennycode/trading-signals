import {MFI as MFIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const MFI: IndicatorConfig = {
  chartTitle: 'MFI (14)',
  color: '#10b981',
  createIndicator: () => new MFIClass(14),
  description: 'Money Flow Index',
  details:
    "MFI multiplies each candle's typical price (the average of its high, low and close) by its volume. It groups that money flow by whether the typical price rose or fell. A reading of 80 means 80% of the measured flow came from candles where the typical price rose.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close', 'volume']}),
  id: 'mfi',
  name: 'MFI',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['close', 'volume']}),
  type: 'single',
  yAxisLabel: 'MFI',
};
