import {z} from 'zod';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from '../util/atrUnits.js';

const ONE_HOUR_IN_MS = 3_600_000;

/** Node.js runs a longer timer at once, so a longer interval would ask without pause. */
const MAX_TIMER_MS = 2_147_483_647;

export const AtrTrailSchema = z
  .object({
    /** Average ranges between the latest daily high and the stop. */
    atrMultiple: z.number().positive().default(DEFAULT_ATR_TRAIL_MULTIPLE),
    /** How often the stops are brought up. Each look banks the high of the day it runs on. */
    everyMs: z.number().int().positive().max(MAX_TIMER_MS).default(ONE_HOUR_IN_MS),
    /** The US-listed holdings to guard. */
    symbols: z
      .array(z.string().min(1))
      .min(1)
      .refine(symbols => new Set(symbols).size === symbols.length, 'Name each symbol once.'),
  })
  .strict();

export type AtrTrailConfig = z.input<typeof AtrTrailSchema>;

export const AtrTrailStateSchema = z.looseObject({
  /** The trigger each holding's stop was last moved to, which the next one may not go below. */
  stops: z.record(z.string(), z.string()).default({}),
});

export type AtrTrailState = z.output<typeof AtrTrailStateSchema>;
