import type {Candle, TradingPair} from '@typedtrader/exchange';
import type {BacktestConfig} from './BacktestConfig.js';

/** The past bars a strategy may ask for, served by the simulated broker. */
export function backtestMarket(broker: BacktestConfig['broker']) {
  return {
    getRecentCandles: broker.getRecentCandles.bind(broker),
    getRecentCandlesForPairs: async (pairs: readonly TradingPair[], count: number, intervalInMillis: number) => {
      const byPair = new Map<string, Candle[]>();
      // As live, an instrument whose history cannot be read is left out rather than failing the rest.
      for (const pair of pairs) {
        await broker
          .getRecentCandles(pair, count, intervalInMillis)
          .then(candles => byPair.set(pair.asString('/'), candles))
          .catch(() => undefined);
      }
      return byPair;
    },
  };
}
