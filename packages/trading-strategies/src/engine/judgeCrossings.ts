import {IndicatorNotReady} from './IndicatorNotReady.js';
import type {BatchedCandle} from '@typedtrader/exchange';
import type {CloseRule, OpenRule} from './types.js';
import {isCrossing, keyOf} from './matching.js';

/**
 * Judges every crossing rule, in both slots, before any rule is allowed to fire. A crossing
 * compares against the last answer it gave, so a rule left unevaluated — because a rule above it
 * fired, or because the position was on the other side — would come back to a stale answer and
 * read a move that never happened.
 */
export function judgeCrossings<F>(options: {
  factsFor: (prices: BatchedCandle) => F;
  previous: Readonly<Record<string, boolean>>;
  pricesFor: (rule: OpenRule<F> | CloseRule<F>) => BatchedCandle | undefined;
  slots: readonly (readonly ['close' | 'open', readonly (OpenRule<F> | CloseRule<F>)[]])[];
}): {answers: Record<string, boolean>; changed: boolean; turnedTrue: Set<string>} {
  const {factsFor, previous, pricesFor, slots} = options;
  const turnedTrue = new Set<string>();
  const answers = {...previous};
  let changed = false;

  for (const [slot, rules] of slots) {
    for (const [index, rule] of rules.entries()) {
      const {when} = rule;
      if (!isCrossing(when)) {
        continue;
      }

      const prices = pricesFor(rule);
      // Its bar has not closed yet, so there is nothing new to compare against.
      if (!prices) {
        continue;
      }

      let now: boolean;
      try {
        now = when.becomes(factsFor(prices));
      } catch (error) {
        if (error instanceof IndicatorNotReady) {
          continue;
        }
        throw error;
      }

      const key = keyOf(slot, index);
      if (now && answers[key] === false) {
        turnedTrue.add(key);
      }
      if (answers[key] !== now) {
        answers[key] = now;
        changed = true;
      }
    }
  }

  return {answers, changed, turnedTrue};
}
