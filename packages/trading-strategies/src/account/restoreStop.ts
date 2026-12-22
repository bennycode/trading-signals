import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {PendingOrder} from '@typedtrader/exchange';
import type {DesiredOrder, RouteOutcome} from './OrderRouter.js';

/** `uncertain` while the order may have reached the broker without its answer reaching us. */
export type Placement = {readonly outcome: RouteOutcome; readonly uncertain: boolean};

/**
 * A stop cancelled for a replacement the broker turned down would leave the holding unprotected until
 * the next decision, so it is put back. Not while the replacement may still have landed: two stops
 * could then sell the holding twice.
 */
export async function restoreStop(
  previous: PendingOrder | undefined,
  replacement: Placement,
  place: (order: DesiredOrder) => Promise<Placement>
): Promise<Placement> {
  const {outcome, uncertain} = replacement;
  if (uncertain || !('reason' in outcome) || previous?.type !== OrderType.STOP || previous.side !== OrderSide.SELL) {
    return replacement;
  }
  const {side, size, stopPrice, type} = previous;
  const restored = await place({advice: {amount: size, amountIn: 'base', side, stopPrice, type}, slot: outcome.slot});
  const result =
    'reason' in restored.outcome ? `could not be put back: ${restored.outcome.reason.message}` : 'was put back';
  const reason = new Error(`${outcome.reason.message} (The previous stop at ${stopPrice} ${result})`, {
    cause: outcome.reason,
  });
  return {outcome: {...outcome, reason}, uncertain: restored.uncertain};
}
