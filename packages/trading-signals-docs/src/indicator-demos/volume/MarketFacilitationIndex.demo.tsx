import {MarketFacilitationIndex as MarketFacilitationIndexClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const MarketFacilitationIndex: IndicatorConfig = {
  chartTitle: 'Market Facilitation Index',
  color: '#f97316',
  createIndicator: () => new MarketFacilitationIndexClass(),
  description: 'Market Facilitation Index',
  details:
    "The Market Facilitation Index divides the difference between a candle's high and low by its volume. A range of 2 on 1,000 shares gives a reading of 0.002. If volume doubles and the range stays the same, the reading halves.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'volume']}),
  id: 'marketfi',
  name: 'MARKETFI',
  processData: makeProcessData({addInputs: ['close', 'high', 'low', 'volume'], rowInputs: ['high', 'low', 'volume']}),
  type: 'single',
  yAxisLabel: 'MARKETFI',
};
