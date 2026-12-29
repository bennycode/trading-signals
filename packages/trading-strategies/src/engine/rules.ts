import type {CloseRule} from './types.js';
import {ProtectionSchema, type ProtectionSettings} from './protectionSchema.js';
import {type ProtectionFacts, type ProtectionOptions, priceFor, thresholdPrice} from './protectionThreshold.js';

/**
 * Reads a value that a rule's `when` has already proved present, for the `limit` and sizing
 * callbacks that run afterwards. Throwing rather than substituting a fallback keeps a wrong price
 * or size from reaching the broker as an order.
 */
export function required<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) {
    throw new Error(`${what} is missing although the rule reading it matched`);
  }
  return value;
}

/**
 * One kill switch: an exit that fires when price reaches the threshold and then ends the
 * strategy. The engine re-places it until the position is gone and never opens again, because a
 * switch firing means the reason for holding was wrong.
 *
 * Judged on every candle rather than on the strategy's `interval`, because a stop that waits for
 * an hourly bar is not a stop.
 */
function killSwitch<Config>(
  label: string,
  sign: 1 | -1,
  options: ProtectionOptions<Config>
): CloseRule<ProtectionFacts<Config>> {
  const threshold = thresholdPrice(options, sign);
  const comparison = sign < 0 ? '<=' : '>=';

  return {
    because: facts => {
      const move = facts.position ? ` (${facts.position.unrealizedPct.toFixed(2)}%)` : '';
      return `${label}: close ${facts.candle.close.toFixed()}${move} ${comparison} ${threshold(facts)?.toFixed() ?? '?'}`;
    },
    limit: priceFor(options, threshold),
    then: 'finish',
    timeframe: '1m',
    when: facts => {
      const target = threshold(facts);
      if (target === undefined) {
        return false;
      }
      return sign < 0 ? facts.candle.close.lte(target) : facts.candle.close.gte(target);
    },
  };
}

/**
 * Sells the position and stops the strategy once price has fallen to the threshold.
 *
 * Contributes a rule that never fires while every threshold resolves to `undefined`, so a
 * strategy can expose them as optional config and run unprotected when none is set.
 */
export function stopLoss<Config>(options: ProtectionOptions<Config>): CloseRule<ProtectionFacts<Config>> {
  return killSwitch('Stop-loss', -1, options);
}

/** Sells the position and stops the strategy once price has risen to the threshold. */
export function takeProfit<Config>(options: ProtectionOptions<Config>): CloseRule<ProtectionFacts<Config>> {
  return killSwitch('Take-profit', 1, options);
}

/**
 * Both kill switches, wired to the settings of {@link ProtectionSchema}. A strategy extending
 * that schema adds this one rule instead of repeating the wiring, which is what keeps every
 * strategy's protection settings meaning the same thing.
 */
export function protection<Config extends ProtectionSettings>(): CloseRule<ProtectionFacts<Config>>[] {
  return [
    stopLoss<Config>({
      as: ({config}) => config.stopLossOrder,
      atr: ({config}) => config.stopLossAtr,
      atrMultiple: ({config}) => config.stopLossAtrMultiple,
      nominal: ({config}) => config.stopLossNominal,
      pct: ({config}) => config.stopLossPct,
      price: ({config}) => config.stopLossPrice,
    }),
    takeProfit<Config>({
      as: ({config}) => config.takeProfitOrder,
      nominal: ({config}) => config.takeProfitNominal,
      pct: ({config}) => config.takeProfitPct,
      price: ({config}) => config.takeProfitPrice,
    }),
  ];
}
