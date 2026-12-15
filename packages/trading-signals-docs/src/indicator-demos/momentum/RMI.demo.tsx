import {indicatorExample} from '../../utils/indicatorExample';
import {RMI as RMIClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const RMI: IndicatorConfig = {
  chartTitle: 'RMI (14, 5)',
  color: '#a855f7',
  createIndicator: indicatorExample(RMIClass),
  description: 'Relative Momentum Index',
  details:
    "Roger Altman's generalization of RSI, published in Technical Analysis of Stocks & Commodities (February 1993): momentum is measured as the close's change over a multi-bar span (default 5) instead of bar-to-bar, and Wilder-smoothing the up and down streams yields an oscillator from 0 to 100. The multi-bar span filters out bar-to-bar noise, so readings swing more decisively into overbought (70 and above) and oversold (30 and below) territory than RSI. With a one-bar span, RMI degenerates into RSI.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'rmi',
  name: 'RMI',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'RMI',
};
