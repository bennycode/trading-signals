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
      if (requested.asString('/') !== pair.asString('/') || candles.length === 0) {
        return [];
      }
      const from = Date.parse(startTimeFirstCandle);
      const until = Date.parse(startTimeLastCandle);
      const batcher = new CandleBatcher(intervalInMillis);
      const bars: Candle[] = [];
      for (const candle of candles) {
        // The live batcher drops partial edge bars and fills in ask prices on its inputs.
        const bar = batcher.addToBatch({...candle});
        if (bar && bar.openTimeInMillis >= from && bar.openTimeInMillis <= until) {
          bars.push(CandleBatcher.toCandle(bar));
        }
      }
      return bars;
    },
  };
}
