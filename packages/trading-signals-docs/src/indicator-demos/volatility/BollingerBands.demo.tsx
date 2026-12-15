import {indicatorExample} from '../../utils/indicatorExample';
import {BollingerBands as BollingerBandsClass} from 'trading-signals';
import type {IndicatorConfig} from '../../utils/types';
import {renderBands} from './renderBands';

const createBollingerBands = indicatorExample(BollingerBandsClass, 20, 2);

export const BollingerBands: IndicatorConfig = {
  color: '#3b82f6',
  createIndicator: createBollingerBands,
  customRender: (cfg, candles) =>
    renderBands(cfg, candles, {
      addCandle: (indicator, candle) => indicator.add(Number(candle.close)),
      createIndicator: createBollingerBands,
      details:
        'Shows price volatility using standard deviations from a moving average. Price touching the upper band may indicate overbought, touching lower band may indicate oversold.',
      label: 'BollingerBands',
      paramString: '20, 2',
    }),
  description: 'Bollinger Bands',
  id: 'bbands',
  name: 'Bollinger Bands',
  type: 'custom',
};
