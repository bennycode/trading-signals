import type {z} from 'zod';
import {SMA} from 'trading-signals';
import {defineStrategy, every} from '../engine/index.js';
import {MarketType} from '../strategy/MarketType.js';
import {SmaCrossoverSchema} from './smaCrossoverSchema.js';

type Settings = z.output<typeof SmaCrossoverSchema>;

function fastLabel({config, fast}: {config: Settings; fast: number}): string {
  return `SMA${config.fastPeriod}@${config.fastTimeframe} (${fast.toFixed(2)})`;
}

function slowLabel({config, slow}: {config: Settings; slow: number}): string {
  return `SMA${config.slowPeriod}@${config.slowTimeframe} (${slow.toFixed(2)})`;
}

/**
 * Classic dual-SMA crossover. Each average has its own bar count and its own bar size, so an
 * SMA10 on one-minute bars can be crossed against an SMA20 on five-minute bars.
 *
 * Both rules are written as `when: {becomes: ...}`, which is what makes them fire at the crossing
 * itself rather than on every bar the fast average spends on one side of the slow.
 */
export const SmaCrossover = defineStrategy(SmaCrossoverSchema)({
  indicators: {
    fast: every(
      config => config.fastTimeframe,
      config => new SMA(config.fastPeriod)
    ),
    slow: every(
      config => config.slowTimeframe,
      config => new SMA(config.slowPeriod)
    ),
  },
  long: {
    close: {
      because: facts => `${fastLabel(facts)} crossed below ${slowLabel(facts)}`,
      quantity: 'all',
      /*
       * `<=`, so a fast average that falls level with the slow one closes rather than waiting for
       * it to go further, which on a flat market may never happen.
       */
      when: {becomes: ({fast, slow}) => fast <= slow},
    },
    open: {
      because: facts => `${fastLabel(facts)} crossed above ${slowLabel(facts)}`,
      spend: 'all',
      when: {becomes: ({fast, slow}) => fast > slow},
    },
  },
  markets: [MarketType.BULLISH, MarketType.BEARISH],
  name: '@typedtrader/strategy-sma-crossover',
});
