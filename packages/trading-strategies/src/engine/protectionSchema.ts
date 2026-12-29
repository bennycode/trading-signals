import {z} from 'zod';
import {positiveNumberString} from '../util/validators.js';

/** The ways of saying where one kill switch goes, of which a config may use one. */
const EXCLUSIVE_FORMS = [
  ['stopLossPct', 'stopLossNominal', 'stopLossPrice', 'stopLossAtr'],
  ['takeProfitPct', 'takeProfitNominal', 'takeProfitPrice'],
] as const;

/**
 * The thresholds `protection` reads when a strategy offers them as config. A strategy
 * extends this schema and adds that rule, so the settings a user sees and the rules that act on
 * them cannot drift apart. Every threshold is optional: a strategy whose user sets none of them
 * runs unprotected.
 */
export const ProtectionSchema = z
  .object({
    /**
     * The instrument's average true range, which places the floor a volatility-scaled distance below
     * the entry instead of a percentage guessed per name. Read once when the strategy is set up
     * rather than followed live, so a quiet stretch cannot creep the floor up into a position it was
     * already protecting — `exchange-cli trail <ticker> --dry-run` reports the current reading.
     *
     * The floor never moves after that. A trailing stop ratchets up and so eventually sells every
     * position it protects, including the winners that pay for the losers.
     */
    stopLossAtr: positiveNumberString.optional(),
    /** Average ranges between the entry and the floor. Needs {@link stopLossAtr} to mean anything. */
    stopLossAtrMultiple: positiveNumberString.default('2'),
    /** Sell everything and stop once the position is down this much counter currency. */
    stopLossNominal: positiveNumberString.optional(),
    /**
     * `"limit"` (the default) offers exactly the threshold, so the loss taken is the loss
     * configured. It can rest unfilled above a market that gapped straight through it, which
     * leaves the position unprotected until price comes back: `"market"` takes whatever the
     * market offers instead and always fills.
     */
    stopLossOrder: z.enum(['limit', 'market']).default('limit'),
    /** Sell everything and stop once the position is down this many percent. */
    stopLossPct: positiveNumberString.optional(),
    /** Sell everything and stop once price reaches this, wherever the position was entered. */
    stopLossPrice: positiveNumberString.optional(),
    /** Sell everything and stop once the position is up this much counter currency. */
    takeProfitNominal: positiveNumberString.optional(),
    /** See `stopLossOrder` for the trade-off between `"limit"` (the default) and `"market"`. */
    takeProfitOrder: z.enum(['limit', 'market']).default('limit'),
    /** Sell everything and stop once the position is up this many percent. */
    takeProfitPct: positiveNumberString.optional(),
    /** Sell everything and stop once price reaches this, wherever the position was entered. */
    takeProfitPrice: positiveNumberString.optional(),
  })
  .check(ctx => {
    for (const forms of EXCLUSIVE_FORMS) {
      const given = forms.filter(form => ctx.value[form] !== undefined);
      if (given.length > 1) {
        ctx.issues.push({
          code: 'custom',
          input: ctx.value,
          message: `${given.join(' and ')} are one exit said in different units, so set only one of them`,
        });
      }
    }
  });

export type ProtectionSettings = z.output<typeof ProtectionSchema>;
