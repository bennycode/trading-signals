import type {z} from 'zod';
import type {Candle} from '@typedtrader/exchange';
import {
  BuyOnceSchema,
  BuyBelowSellAboveSchema,
  CoinFlipSchema,
  MultiIndicatorConfluenceSchema,
  ScalpSchema,
  MeanReversionSchema,
  SmaCrossoverSchema,
  ProtectedSchema,
  TrailingStopSchema,
  suggestScalpOffset,
} from 'trading-strategies';

export {
  BuyOnceSchema,
  BuyBelowSellAboveSchema,
  CoinFlipSchema,
  MultiIndicatorConfluenceSchema,
  ScalpSchema,
  MeanReversionSchema,
  SmaCrossoverSchema,
  ProtectedSchema,
  TrailingStopSchema,
};

export type StrategyId =
  | 'buy-and-hold'
  | 'buy-once'
  | 'buy-below-sell-above'
  | 'coin-flip'
  | 'multi-indicator-confluence'
  | 'scalp'
  | 'mean-reversion'
  | 'sma-crossover'
  | 'protection-only'
  | 'trailing-stop';

export interface StrategyDefinition {
  id: StrategyId;
  name: string;
  description: string;
  schema: z.ZodType;
  getDefaultConfig: (candles: Candle[]) => Record<string, unknown>;
}

function getPriceStats(candles: Candle[]): {firstClose: number; minClose: number; maxClose: number} {
  if (candles.length === 0) {
    return {firstClose: 100, maxClose: 110, minClose: 90};
  }
  const firstClose = parseFloat(candles[0].close);
  let minClose = firstClose;
  let maxClose = firstClose;

  for (let i = 1; i < candles.length; i++) {
    const close = parseFloat(candles[i].close);
    if (close < minClose) {
      minClose = close;
    }
    if (close > maxClose) {
      maxClose = close;
    }
  }

  return {firstClose, maxClose, minClose};
}

export function getStrategyDefinition(id: StrategyId): StrategyDefinition {
  const definition = strategyDefinitions.find(candidate => candidate.id === id);
  if (!definition) {
    throw new Error(`Unknown strategy: ${id}`);
  }
  return definition;
}

export const strategyDefinitions: StrategyDefinition[] = [
  {
    description: 'Buy once and hold until the test ends. The baseline uses this same strategy.',
    getDefaultConfig: () => ({}),
    id: 'buy-and-hold',
    name: 'Buy & Hold',
    schema: BuyOnceSchema,
  },
  {
    description:
      'Place a limit order when the closing price reaches or falls below buyAt. For example, set buyAt to "100" to buy at 100 or less.',
    getDefaultConfig: candles => {
      const {firstClose, minClose} = getPriceStats(candles);
      const buyAt = (firstClose + minClose) / 2;
      return {buyAt: buyAt.toFixed(2)};
    },
    id: 'buy-once',
    name: 'Buy Once',
    schema: BuyOnceSchema,
  },
  {
    description:
      'Flip a coin on each candle to decide whether to buy or sell. Run it twice on the same prices to see how much the result can vary.',
    getDefaultConfig: () => ({}),
    id: 'coin-flip',
    name: 'Coin Flip',
    schema: CoinFlipSchema,
  },
  {
    description:
      'Place a limit buy when the candle closes below buyBelow and a limit sell when it closes above sellAbove. Each order uses the closing price as its limit.',
    getDefaultConfig: candles => {
      const {maxClose, minClose} = getPriceStats(candles);
      const range = maxClose - minClose;
      return {
        buyBelow: (minClose + range * 0.3).toFixed(2),
        sellAbove: (maxClose - range * 0.3).toFixed(2),
      };
    },
    id: 'buy-below-sell-above',
    name: 'Buy Below / Sell Above',
    schema: BuyBelowSellAboveSchema,
  },
  {
    description:
      'Use EMA, MACD, and RSI to filter trades near the Bollinger Bands. Look for buy signals at the lower band and sell signals at the upper band.',
    getDefaultConfig: () => ({
      bollingerDeviationMultiplier: 0.5,
      bollingerPeriod: 5,
      emaLongPeriod: 15,
      emaShortPeriod: 9,
      macdLongPeriod: 7,
      macdShortPeriod: 5,
      macdSignalPeriod: 9,
      rsiOverbought: 65,
      rsiOversold: 45,
      rsiPeriod: 14,
    }),
    id: 'multi-indicator-confluence',
    name: 'Multi-Indicator Confluence',
    schema: MultiIndicatorConfluenceSchema,
  },
  {
    description:
      'Buy above the EMA, then set a sell limit one offset above the entry cost. After a sale, place the next buy limit one offset below the sale price.',
    getDefaultConfig: candles => {
      let offset = '0.10';

      try {
        offset = suggestScalpOffset(candles).toFixed(2);
      } catch {
        // Not enough candles for ATR — use fallback
      }

      return {emaPeriod: 5, offset};
    },
    id: 'scalp',
    name: 'Scalp',
    schema: ScalpSchema,
  },
  {
    description:
      'Calculate Bollinger Bands from 20 hourly bars. Buy when the hourly close is at or below the middle band and sell when it rises above the upper band.',
    getDefaultConfig: () => ({}),
    id: 'mean-reversion',
    name: 'Mean Reversion',
    schema: MeanReversionSchema,
  },
  {
    description:
      'Buy when the fast SMA crosses above the slow SMA. Sell when it falls back to or below the slow SMA. You can set the period and candle size for each average.',
    getDefaultConfig: () => ({fastPeriod: 5, fastTimeframe: '1m', slowPeriod: 10, slowTimeframe: '2m'}),
    id: 'sma-crossover',
    name: 'SMA Crossover',
    schema: SmaCrossoverSchema,
  },
  {
    description:
      'Set a positive Base amount under Initial Balance. This strategy adds a stop-loss and take-profit to the position you already hold.',
    getDefaultConfig: () => ({
      stopLossPct: '5',
      takeProfitPct: '10',
    }),
    id: 'protection-only',
    name: 'Protection Only',
    schema: ProtectedSchema,
  },
  {
    description:
      'Set a positive Base amount under Initial Balance. With the default settings, the strategy requests a sale when the closing price falls 10% from the highest price it has tracked.',
    getDefaultConfig: () => ({exitOrder: 'limit', trailDownPct: '10'}),
    id: 'trailing-stop',
    name: 'Trailing Stop',
    schema: TrailingStopSchema,
  },
];
