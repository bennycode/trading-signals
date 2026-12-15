import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {AlpacaBrokerMock, TradingPair} from '@typedtrader/exchange';
import {candlesAt, tradingPair} from '../engine/testing.js';
import {marketDataFrom} from './marketDataFrom.js';

const FIVE_MINUTES = 5 * 60_000;
const everything = {
  startTimeFirstCandle: new Date(0).toISOString(),
  startTimeLastCandle: new Date(3_600_000).toISOString(),
};

describe('marketDataFrom', () => {
  it('batches one-minute candles into the bar size asked for', async () => {
    const source = marketDataFrom(tradingPair, candlesAt(['3', '5', '1', '4', '2', '6', '8', '7', '9', '6']));

    const bars = await source.getCandles(tradingPair, {...everything, intervalInMillis: FIVE_MINUTES});

    expect(
      bars.map(({close, high, low, open, openTimeInMillis, volume}) => ({
        close,
        high,
        low,
        open,
        openTimeInMillis,
        volume,
      }))
    ).toStrictEqual([
      {close: '2', high: '5', low: '1', open: '3', openTimeInMillis: 0, volume: '5'},
      {close: '6', high: '9', low: '6', open: '6', openTimeInMillis: FIVE_MINUTES, volume: '5'},
    ]);
  });

  it('leaves out a bar the candles stop short of', async () => {
    const source = marketDataFrom(tradingPair, candlesAt(['1', '2', '3', '4', '5', '6', '7']));

    const bars = await source.getCandles(tradingPair, {...everything, intervalInMillis: FIVE_MINUTES});

    expect(
      bars.map(bar => bar.openTimeInMillis),
      'two minutes of the second bar are not a bar'
    ).toStrictEqual([0]);
  });

  it('serves nothing for another pair', async () => {
    const source = marketDataFrom(tradingPair, candlesAt(['1', '2']));

    expect(
      await source.getCandles(new TradingPair('ETH', 'USDT'), {...everything, intervalInMillis: 60_000})
    ).toStrictEqual([]);
  });

  it('warms a backtest up on bars that closed before the split, and no later', async () => {
    const series = candlesAt(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    const training = series.slice(0, 8);
    const broker = new AlpacaBrokerMock({
      balances: new Map([['USDT', {available: new Big(1), hold: new Big(0)}]]),
      marketData: marketDataFrom(tradingPair, training),
    });
    broker.setStartTime(series[8]?.openTimeInISO ?? '');

    const minutes = await broker.getRecentCandles(tradingPair, 100, 60_000);
    const bars = await broker.getRecentCandles(tradingPair, 100, FIVE_MINUTES);

    expect(
      minutes.map(bar => bar.close),
      'every training minute, none of validation'
    ).toStrictEqual(training.map(candle => candle.close));
    expect(
      bars.map(bar => bar.close),
      'the second five-minute bar would reach into validation'
    ).toStrictEqual(['5']);
  });
});
