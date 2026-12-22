import {TDS as TDSClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const TDS: IndicatorConfig = {
  chartTitle: 'Tom DeMark Sequential',
  color: '#ec4899',
  createIndicator: () => new TDSClass(),
  description: 'Tom DeMark Sequential',
  details:
    'TDS compares each close with the close four candles earlier. It counts higher or lower closes until the direction changes, skipping ties. On the ninth higher close, `add()` returns `1`. On the ninth lower close, it returns `-1`. Between completed sequences, `add()` returns `null` and `getResult()` keeps the last result.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'tds',
  name: 'TDS',
  processData: makeProcessData({alwaysStable: true, rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'TDS',
};
