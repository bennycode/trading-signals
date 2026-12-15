import {indicatorExample} from '../../utils/indicatorExample';
import {DonchianChannels as DonchianChannelsClass} from 'trading-signals';
import type {IndicatorConfig} from '../../utils/types';
import {renderBands} from './renderBands';

const createDonchianChannels = indicatorExample(DonchianChannelsClass, 20);

export const DonchianChannels: IndicatorConfig = {
  color: '#14b8a6',
  createIndicator: createDonchianChannels,
  customRender: (cfg, candles) =>
    renderBands(cfg, candles, {
      addCandle: (indicator, candle) => indicator.add({high: Number(candle.high), low: Number(candle.low)}),
      createIndicator: createDonchianChannels,
      details:
        'Frames the recent trading range: the upper band tracks the highest high and the lower band the lowest low of the interval, with the middle band halfway between. A widening channel signals rising volatility, and trend followers read new channel extremes as breakout levels.',
      label: 'DonchianChannels',
      paramString: '20',
    }),
  description: 'Donchian Channels',
  id: 'donchian-channels',
  name: 'Donchian Channels',
  type: 'custom',
};
