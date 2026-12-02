import {z} from 'zod';
import {defineStrategy, trailingStop} from '../engine/index.js';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from '../util/atrUnits.js';
import {MarketType} from '../strategy/MarketType.js';
import {positiveNumberString} from '../util/validators.js';

export const TrailingStopSchema = z.object({
  /**
   * `"limit"` (the default) offers exactly the trail target, which is predictable but can miss a
   * gap. `"market"` takes whatever the market offers and always fills.
   */
  exitOrder: z.enum(['limit', 'market']).default('limit'),
  /**
   * A price the trail refuses to anchor below. Without it the anchor starts at the first high the
   * strategy sees, which for a position opened elsewhere is whatever candle it attached on rather
   * than a price that means anything — a cost basis or a recent swing high does.
   */
  pivotPrice: positiveNumberString.optional(),
  /**
   * The instrument's average true range, read once when the strategy is set up rather than
   * followed live, so a quiet stretch cannot creep the stop up into a position it was already
   * protecting. `exchange-cli trail <ticker> --dry-run` reports the current reading.
   */
  trailAtr: positiveNumberString.optional(),
  /** Average ranges between the anchor and the exit. Needs {@link trailAtr} to mean anything. */
  trailAtrMultiple: positiveNumberString.default(`${DEFAULT_ATR_TRAIL_MULTIPLE}`),
  /** Exit once price falls this many percent from the anchor. */
  trailDownPct: positiveNumberString.optional(),
  /**
   * How far above the anchor a new high has to reach before it becomes the anchor, as a percent.
   * Without it every higher high moves the anchor, so the exit tightens on every tick up; with it
   * the anchor holds until the move is worth following, and the exit keeps the room it had.
   */
  trailUpPct: positiveNumberString.optional(),
});

export type TrailingStopConfig = z.input<typeof TrailingStopSchema>;
type Settings = z.output<typeof TrailingStopSchema>;

/**
 * Guards a position it did not open — bought by hand, by another strategy, or carried across a
 * restart — and sells it once price falls a percentage or a multiple of the instrument's average
 * range from the best price seen since. It has
 * no entry rule at all, so there is nothing to buy the position back: the exit is terminal and
 * the session is torn down after it.
 */
export const TrailingStop = defineStrategy(TrailingStopSchema)({
  long: {
    close: trailingStop<Settings>({
      as: ({config}) => config.exitOrder,
      atr: ({config}) => config.trailAtr,
      atrMultiple: ({config}) => config.trailAtrMultiple,
      /*
       * The ten percent stands in only where no distance was named at all. Applying it alongside an
       * ATR trail would hand {@link trailStop} a candidate that is almost always the looser of the
       * two, so the range the user asked to trail by would be computed and then never bind.
       */
      pct: ({config}) => config.trailDownPct ?? (config.trailAtr === undefined ? '10' : undefined),
      pivot: ({config}) => config.pivotPrice,
    }),
  },
  markets: [MarketType.BULLISH],
  name: '@typedtrader/strategy-trailing-stop',
  ratchetBy: config => config.trailUpPct,
});
