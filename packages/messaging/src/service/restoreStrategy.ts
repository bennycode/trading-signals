import {createStrategy} from 'trading-strategies';
import {z} from 'zod';
import type {StrategyAttributes} from '../database/models/Strategy.js';

const persistedStateSchema = z.record(z.string(), z.unknown());

/** A candle strategy as its row left it, so a restart continues where it stopped. */
export function restoreStrategy(row: StrategyAttributes) {
  const strategy = createStrategy(row.strategyName, JSON.parse(row.config));
  if (row.state) {
    strategy.restoreState(persistedStateSchema.parse(JSON.parse(row.state)));
  }
  return strategy;
}
