import Big from 'big.js';

/**
 * Snaps a price onto the instrument's tick, since a price between ticks cannot be placed.
 *
 * The direction is the caller's to choose and is never neutral: a long's exit rounds up and a
 * short's rounds down, so that rounding always costs the venue a fraction of a tick rather than
 * eating into the profit the price was solved for.
 */
export function roundToTick(price: Big, tick: Big, mode: typeof Big.roundUp | typeof Big.roundDown): Big {
  if (tick.lte(0)) {
    return price;
  }
  return price.div(tick).round(0, mode).mul(tick);
}

export interface ExitPriceInput {
  /** The currency every amount here is denominated in, used only to make errors readable. */
  currency: string;
  entryFee: Big;
  entryPrice: Big;
  /** The fee the venue quotes for closing at this notional, already in `currency`. */
  estimateExitFee: (notional: Big, price: Big) => Promise<Big>;
  isShort: boolean;
  minProfit: Big;
  size: Big;
  tick: Big;
}

export interface ExitPriceResult {
  /** A long's total outlay including its fee, or a short's proceeds net of it. */
  entryValue: Big;
  exitFee: Big;
  price: Big;
  profit: Big;
}

/**
 * The price at which closing a position finally clears `minProfit`.
 *
 * Solved for rather than divided out, because a fee is not reliably a rate — IBKR bills per share
 * with a per-order floor, so the fee at the answer is not a fixed multiple of the fee at the
 * guess. Each round prices the fee at the current candidate and moves the price to cover it,
 * which settles because a step changes the fee by less than it changes the price.
 *
 * A long paid `gross` plus its fee and has to earn that back; a short already received `gross`
 * less its fee and has to buy back for less than that. The fee moves the bar the same way in both
 * cases — against the trader — but the price runs in opposite directions.
 */
export async function solveExitPrice(input: ExitPriceInput): Promise<ExitPriceResult> {
  const {currency, entryFee, entryPrice, estimateExitFee, isShort, minProfit, size, tick} = input;

  const gross = entryPrice.mul(size);
  const entryValue = isShort ? gross.minus(entryFee) : gross.plus(entryFee);

  // Enough rounds to settle, few enough that an unusual fee curve cannot spin here forever.
  const MAX_ROUNDS = 8;
  const {exitFee, price} = isShort
    ? await solveShort({currency, entryValue, estimateExitFee, maxRounds: MAX_ROUNDS, minProfit, size, tick})
    : await solveLong({entryValue, estimateExitFee, maxRounds: MAX_ROUNDS, minProfit, size, tick});

  const exitValue = isShort ? price.mul(size).plus(exitFee) : price.mul(size).minus(exitFee);

  return {
    entryValue,
    exitFee,
    price,
    profit: isShort ? entryValue.minus(exitValue) : exitValue.minus(entryValue),
  };
}

/** The floor a long has to sell above, rounded up so rounding never gives the profit away. */
async function solveLong(input: {
  entryValue: Big;
  estimateExitFee: (notional: Big, price: Big) => Promise<Big>;
  maxRounds: number;
  minProfit: Big;
  size: Big;
  tick: Big;
}): Promise<{exitFee: Big; price: Big}> {
  const {entryValue, estimateExitFee, maxRounds, minProfit, size, tick} = input;

  // What the sale has to bring in: the entry, its fee, and the profit asked for.
  const target = entryValue.plus(minProfit);
  let price = roundToTick(target.div(size), tick, Big.roundUp);
  let exitFee = new Big(0);

  for (let round = 0; round < maxRounds; round++) {
    exitFee = await estimateExitFee(price.mul(size), price);
    const needed = roundToTick(target.plus(exitFee).div(size), tick, Big.roundUp);

    if (needed.lte(price)) {
      break;
    }

    price = needed;
  }

  return {exitFee, price};
}

/** The ceiling a short has to buy back below, rounded down for the same reason. */
async function solveShort(input: {
  currency: string;
  entryValue: Big;
  estimateExitFee: (notional: Big, price: Big) => Promise<Big>;
  maxRounds: number;
  minProfit: Big;
  size: Big;
  tick: Big;
}): Promise<{exitFee: Big; price: Big}> {
  const {currency, entryValue, estimateExitFee, maxRounds, minProfit, size, tick} = input;

  // The most the buy-back may cost, fee included.
  const budget = entryValue.minus(minProfit);

  if (budget.lte(0)) {
    throw new Error(
      `Closing this short for a profit of ${minProfit.toFixed()} ${currency} would need a price at or below zero, because the position only took in ${entryValue.toFixed()}.`
    );
  }

  let price = roundToTick(budget.div(size), tick, Big.roundDown);
  let exitFee = new Big(0);

  for (let round = 0; round < maxRounds; round++) {
    exitFee = await estimateExitFee(price.mul(size), price);

    if (price.mul(size).plus(exitFee).lte(budget)) {
      break;
    }

    /*
     * The buy-back fee has eaten the whole budget, so no price above zero closes this short for
     * the profit asked. Caught here rather than left to converge, which would otherwise hand back
     * a price of zero or less and look like an answer.
     */
    if (budget.minus(exitFee).lte(0)) {
      throw new Error(
        `Closing this short for a profit of ${minProfit.toFixed()} ${currency} is impossible: the exit fee of ${exitFee.toFixed()} alone exceeds the ${budget.toFixed()} the position has to spend.`
      );
    }

    price = roundToTick(budget.minus(exitFee).div(size), tick, Big.roundDown);
  }

  if (price.lte(0)) {
    throw new Error(
      `Closing this short for a profit of ${minProfit.toFixed()} ${currency} would need a price of ${price.toFixed()}, which cannot be placed.`
    );
  }

  return {exitFee, price};
}
