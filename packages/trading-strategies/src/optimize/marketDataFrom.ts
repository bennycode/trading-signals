import {CandleBatcher} from '@typedtrader/exchange';
import type {Candle, MarketDataSource, TradingPair} from '@typedtrader/exchange';

/**
 * Serves candles already on hand as the market data of a broker mock, batched up to whatever bar
 * size a strategy's warm-up asks for. Hand it the candles before a backtest window, e.g. the
 * `history` an optimizer gives its broker factory, and the strategy warms up on them. The candles
 * have to be no larger than the bars asked for, and are only served for the pair they are of.
 */
export function marketDataFrom(pair: TradingPair, candles: readonly Candle[]): Pick<MarketDataSource, 'getCandles'> {
  return {
    getCandles: async (requested, {intervalInMillis, startTimeFirstCandle, startTimeLastCandle}) => {
      const last = candles.at(-1);
      if (requested.asString('/') !== pair.asString('/') || last === undefined) {
        return [];
      }
      const from = Date.parse(startTimeFirstCandle);
      const until = Date.parse(startTimeLastCandle);
      const end = last.openTimeInMillis + last.sizeInMillis;
      // A bar the candles stop short of has not closed yet, and would pass a partial range for a whole one.
      return CandleBatcher.toCandles(CandleBatcher.batchMany([...candles], intervalInMillis)).filter(
        bar =>
          bar.openTimeInMillis >= from &&
          bar.openTimeInMillis <= until &&
          bar.openTimeInMillis + intervalInMillis <= end
      );
    },
  };
}
