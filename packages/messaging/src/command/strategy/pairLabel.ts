import {z} from 'zod';
import type {StrategyAttributes} from '../../database/models/Strategy.js';

/** Stored in place of a pair by strategies that trade many instruments on their account. */
export const ACCOUNT_WIDE = '*';

const NamesSymbols = z.object({symbols: z.array(z.string()).min(1)});

/** Tells the user which instruments a strategy was given, where the stored {@link ACCOUNT_WIDE} would hide them. */
export function pairLabel(row: Pick<StrategyAttributes, 'config' | 'pair'>): string {
  if (row.pair !== ACCOUNT_WIDE) {
    return row.pair;
  }
  const config = NamesSymbols.safeParse(JSON.parse(row.config));
  return config.success ? config.data.symbols.join(', ') : 'whole account';
}
