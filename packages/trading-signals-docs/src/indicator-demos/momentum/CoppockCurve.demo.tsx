import {CoppockCurve as CoppockCurveClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const CoppockCurve: IndicatorConfig = {
  chartTitle: 'Coppock Curve (10/14/11)',
  color: '#f97316',
  createIndicator: () => new CoppockCurveClass(),
  description: 'Coppock Curve',
  details:
    'The Coppock Curve adds the percentage changes over 14 and 11 periods, then smooths the sum with a 10-period weighted moving average. The original calculation uses monthly candles. Here each period represents one hour.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'coppock',
  name: 'Coppock Curve',
  processData: makeProcessData({rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'Coppock',
};
