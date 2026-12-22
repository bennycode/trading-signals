import {ProjectionOscillator as ProjectionOscillatorClass} from 'trading-signals';
import {makeProcessData} from '../../utils/processData';
import {buildTableColumns} from '../../utils/tableColumns';
import type {IndicatorConfig} from '../../utils/types';

export const ProjectionOscillator: IndicatorConfig = {
  chartTitle: 'PO (14)',
  color: '#f97316',
  createIndicator: () => new ProjectionOscillatorClass({interval: 14}),
  description: 'Projection Oscillator',
  details:
    'The Projection Oscillator uses the slope of a line fitted to recent closes to project earlier highs and lows to the latest candle. It then locates the close between the projected extremes. A reading of 80 puts the close 80% of the way from the lower band to the upper band.',
  getTableColumns: indicator => buildTableColumns({indicator, inputs: ['close']}),
  id: 'projection-oscillator',
  name: 'PO',
  processData: makeProcessData({addInputs: ['high', 'low', 'close'], rowInputs: ['close']}),
  type: 'single',
  yAxisLabel: 'PO',
};
