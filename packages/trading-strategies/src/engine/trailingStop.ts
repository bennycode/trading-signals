import Big from 'big.js';
import type {BigSource} from 'big.js';
import {trailStop} from '../util/trailStop.js';
import type {CloseRule} from './types.js';
import {
  type ProtectionFacts,
  type ProtectionOptions,
  type Threshold,
  priceFor,
  resolve,
} from './protectionThreshold.js';

export interface TrailingStopOptions<Config> extends ProtectionOptions<Config> {
  /**
   * The instrument's average range, as one reading rather than a live indicator: the trail is meant
   * to keep the distance it started with, so a range that widens later must not drag the stop in
   * towards a position it was already protecting.
   */
  atr?: Threshold<Config>;
  atrMultiple?: Threshold<Config>;
  pct?: Threshold<Config>;
  /**
   * A price the trail refuses to anchor below. Without it the anchor starts at the first high the
   * engine sees, which for a position opened elsewhere is whatever candle it attached on rather
   * than a price that means anything.
   */
  pivot?: (facts: ProtectionFacts<Config>) => BigSource | undefined;
}

/**
 * Sells the position once price falls away from the best price seen since it opened, by `pct`
 * percent or by `atrMultiple` average ranges. The anchor only ever moves in the position's favour,
 * so the threshold never loosens. Stops the strategy, like `stopLoss`.
 *
 * Given both distances it trails by the looser of them, so neither unit can tighten the stop the
 * other allows — see {@link trailStop}.
 */
export function trailingStop<Config>(options: TrailingStopOptions<Config>): CloseRule<ProtectionFacts<Config>> {
  const anchor = (facts: ProtectionFacts<Config>): Big | undefined => {
    if (!facts.position) {
      return undefined;
    }
    const pivot = options.pivot?.(facts);
    const floor = pivot === undefined ? undefined : new Big(pivot);
    return floor?.gt(facts.position.bestPrice) ? floor : facts.position.bestPrice;
  };

  const threshold = (facts: ProtectionFacts<Config>): Big | undefined => {
    const peak = anchor(facts);
    const atr = resolve(options.atr, facts);
    const atrMultiple = resolve(options.atrMultiple, facts);
    const trailDownPct = resolve(options.pct, facts);

    if (peak === undefined) {
      return undefined;
    }

    if (atr !== undefined && atrMultiple !== undefined) {
      return trailDownPct === undefined
        ? trailStop({atr, atrMultiple, peak})
        : trailStop({atr, atrMultiple, peak, trailDownPct});
    }

    return trailDownPct === undefined ? undefined : trailStop({peak, trailDownPct});
  };

  return {
    because: facts =>
      `Trailing stop: close ${facts.candle.close.toFixed()} <= ${threshold(facts)?.toFixed() ?? '0'} (best ${anchor(facts)?.toFixed() ?? '0'})`,
    limit: priceFor(options, threshold),
    then: 'finish',
    timeframe: '1m',
    when: facts => {
      const stop = threshold(facts);
      return stop !== undefined && facts.candle.close.lte(stop);
    },
  };
}
