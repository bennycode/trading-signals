import {Qstick as QstickClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const Qstick: IndicatorConfig = {
  chartTitle: 'Qstick (8)',
  color: '#0d9488',
  createIndicator: () => new QstickClass(),
  description: 'Qstick',
  details:
    "Qstick averages each candle's close minus its open. With the default eight candles, a reading of 0.25 means the closes were 0.25 price units above their opens on average.",
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['open', 'high', 'low', 'close']}),
  id: 'qstick',
  name: 'Qstick',
  processData: makeProcessData({rowInputs: ['open', 'high', 'low', 'close']}),
  type: 'single',
  yAxisLabel: 'Qstick',
};
