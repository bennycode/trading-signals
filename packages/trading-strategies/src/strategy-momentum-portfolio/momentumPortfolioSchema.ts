import {z} from 'zod';

const ONE_HOUR_IN_MS = 3_600_000;

export const MomentumPortfolioSchema = z
  .object({
    /**
     * Names held on the account to hand to the strategy, which it then rebalances and floors as its
     * own. A position it does not own counts for nobody: it is left out of the ranking and of the
     * equity the sleeve is sized against, so a portfolio whose ownership was lost would buy a second
     * sleeve beside the first and leave the first without floors. Listing those names here gives them
     * back. One another strategy owns, or one with an order placed by hand still working, is not taken.
     *
     * A name is taken as soon as the strategy looks at the account, in a dry run as well, so the run
     * previews the rebalance the live one would place. Taking it keeps other strategies off it, so a
     * name the account no longer holds belongs out of the list.
     */
    adopt: z.array(z.string()).default([]),
    /**
     * How many average ranges below the price a holding's protective floor rests, or `0` for none.
     * Every holding's floor is set again from the latest price once a month's rebalance is done.
     *
     * Replayed over 2022-03 to 2026-12, `2` took the fall from 37.8% to 24.0% and the return from
     * 170.1% to 93.7%: the index's own risk, at more than the index's return.
     */
    atrMultiple: z.number().nonnegative().default(2),
    /**
     * Reports the orders it would place and places nothing. On by default, because the first
     * rebalance sells everything the strategy owns that is not in the ranking, and that is not a
     * thing to find out afterwards.
     */
    dryRun: z.boolean().default(true),
    /** How often the strategy looks at the account. A month missed while down is picked up next time. */
    everyMs: z.number().int().positive().default(ONE_HOUR_IN_MS),
    /** Largest number of orders one rebalance may place before it refuses and reports instead. */
    maxOrders: z.number().int().positive().default(60),
    /**
     * Names to hold. The measured edge sits near the head of the ranking and has faded by about rank
     * thirty, where the portfolio tracks the index instead.
     */
    topN: z.number().int().positive().default(20),
  })
  .strict();

export type MomentumPortfolioConfig = z.input<typeof MomentumPortfolioSchema>;

export const MomentumStateSchema = z.looseObject({
  /**
   * The names from `adopt` the strategy has taken in, so each is brought into the portfolio once. A
   * name taken after the month was traded would otherwise sit outside the sleeve and under no floor
   * until the next month came round.
   */
  adopted: z.array(z.string()).default([]),
  /** The floor each holding rests under, from the last completed rebalance. */
  floors: z.record(z.string(), z.string()).default({}),
  /** The month whose rebalance was dry-run and reported, so it is reported once. */
  reportedWindow: z.string().nullable().default(null),
  /** The month whose rebalance was carried out in full. */
  tradedWindow: z.string().nullable().default(null),
});

export type MomentumState = z.output<typeof MomentumStateSchema>;
