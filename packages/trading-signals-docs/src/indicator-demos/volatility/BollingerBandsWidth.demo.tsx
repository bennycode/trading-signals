import {BollingerBands, BollingerBandsWidth as BollingerBandsWidthClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const BollingerBandsWidth: IndicatorConfig = {
  chartTitle: 'BBW (20, 2)',
  color: '#10b981',
  createIndicator: () => new BollingerBandsWidthClass(new BollingerBands(20, 2)),
  description: 'Bollinger Bands Width',
  details:
    'Bollinger Bands Width measures the gap between the outer bands relative to the middle band. If the bands sit at 105, 100, and 95, the gap is 10. Dividing by the middle value of 100 gives a reading of 0.1, or 10%.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'bbw',
  name: 'BBW',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'BBW',
};
