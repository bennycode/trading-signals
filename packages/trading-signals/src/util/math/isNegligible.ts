/** Far below any real price move, yet far above the rounding error of a 64-bit number. */
const TOLERANCE = 1e-10;

/**
 * Tells whether a value is only rounding residue compared to the scale it was derived from.
 *
 * Averages of a market that stopped moving approach zero without reaching it. Dividing by what is
 * left turns rounding errors into readings, so such a value has to count as zero.
 */
export function isNegligible(value: number, scale: number) {
  return Math.abs(value) <= Math.abs(scale) * TOLERANCE;
}
