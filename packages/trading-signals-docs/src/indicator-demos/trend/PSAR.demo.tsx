import {PSAR as PSARClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const PSAR: IndicatorConfig = {
  chartTitle: 'Parabolic SAR',
  color: '#f97316',
  createIndicator: () => new PSARClass({accelerationMax: 0.2, accelerationStep: 0.02}),
  description: 'Parabolic SAR',
  details:
    'Parabolic SAR calculates a stop level below the price in an uptrend and above it in a downtrend. Each new high in an uptrend or new low in a downtrend increases the acceleration factor until it reaches the configured maximum.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['high', 'low', 'close']}),
  id: 'psar',
  name: 'PSAR',
  processData: makeProcessData({rowInputs: ['high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'Price',
};
