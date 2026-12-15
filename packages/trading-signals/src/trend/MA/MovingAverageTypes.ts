import type * as trend from '../index.js';

/** The moving averages that an indicator can construct with a user-supplied interval. */
export const SMOOTHING_AVERAGES = [
  'ALMA',
  'EMA',
  'FRAMA',
  'HMA',
  'McGinleyDynamic',
  'RMA',
  'SMA',
  'SuperSmoother',
  'T3',
  'TRIMA',
  'VIDYA',
  'WMA',
  'WSMA',
  'ZLEMA',
] as const;

export type MovingAverageTypes = (typeof trend)[(typeof SMOOTHING_AVERAGES)[number]];
