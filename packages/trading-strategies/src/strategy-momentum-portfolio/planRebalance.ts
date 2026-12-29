import Big from 'big.js';
import type {MomentumConfig, Ranked} from './momentumRanking.js';

export type Holding = {readonly price: Big; readonly size: Big; readonly symbol: string};

export type RebalanceOrder =
  | {readonly kind: 'sell'; readonly reason: 'left the ranking'; readonly symbol: string}
  | {readonly kind: 'sell'; readonly reason: 'trim to target'; readonly size: Big; readonly symbol: string}
  | {
      readonly kind: 'buy';
      readonly reason: 'entered the ranking' | 'top up to target';
      readonly spend: Big;
      readonly symbol: string;
    };

export type RebalancePlan =
  | {readonly refusal: string}
  | {
      /** The floor each target name should rest under once its buy has filled. */
      readonly floors: ReadonlyMap<string, Big>;
      readonly orders: readonly RebalanceOrder[];
      readonly perName: Big;
    };

/**
 * Smallest fraction of a target weight worth trading. A rebalance that moves a position by a fraction
 * of a percent pays a spread for nothing, and at twenty names those crumbs add up to a handful of
 * pointless orders every month.
 */
export const MIN_TRADE_FRACTION = 0.05;

/**
 * The orders that bring the holdings to an equal weight in each target name, sells first, and the
 * floor each target name should rest under.
 *
 * Refuses rather than guesses when the ranking is too short to fill the portfolio: a month where the
 * data arrived incomplete would otherwise concentrate the whole account into whatever few names did
 * rank, which is the opposite of what the sizing is for.
 */
export function planRebalance(input: {
  config: MomentumConfig;
  /** What the portfolio is worth: its free cash and its holdings at their latest close. */
  equity: Big;
  holdings: readonly Holding[];
  prices: ReadonlyMap<string, Big>;
  target: readonly Ranked[];
}): RebalancePlan {
  const {config, equity, holdings, prices, target} = input;
  if (target.length < config.topN) {
    return {
      refusal: `Only ${target.length} of ${config.topN} names ranked, so the account would be concentrated into too few. Check the price data before trading.`,
    };
  }
  if (equity.lte(0)) {
    return {refusal: `The portfolio is worth ${equity.toFixed()}, so there is nothing to allocate.`};
  }

  const wanted = new Set(target.map(entry => entry.symbol));
  const held = new Map(holdings.map(holding => [holding.symbol, holding]));
  const perName = equity.div(target.length);
  const sells: RebalanceOrder[] = holdings
    .filter(holding => !wanted.has(holding.symbol))
    .map(holding => ({kind: 'sell', reason: 'left the ranking', symbol: holding.symbol}));
  const buys: RebalanceOrder[] = [];
  const floors = new Map<string, Big>();

  for (const entry of target) {
    const price = prices.get(entry.symbol);
    if (price === undefined || price.lte(0)) {
      continue;
    }
    const floor = price.minus(new Big(entry.atr).times(config.atrMultiple));
    if (config.atrMultiple > 0 && floor.gt(0)) {
      floors.set(entry.symbol, floor);
    }
    const holding = held.get(entry.symbol);
    const current = holding ? holding.size.times(price) : new Big(0);
    const delta = perName.minus(current);
    // Below the threshold the drift is left alone rather than paying a spread to shave it.
    if (delta.abs().lt(perName.times(MIN_TRADE_FRACTION))) {
      continue;
    }
    if (delta.gt(0)) {
      buys.push({
        kind: 'buy',
        reason: holding ? 'top up to target' : 'entered the ranking',
        spend: delta,
        symbol: entry.symbol,
      });
    } else {
      sells.push({kind: 'sell', reason: 'trim to target', size: delta.abs().div(price), symbol: entry.symbol});
    }
  }

  return {floors, orders: [...sells, ...buys], perName};
}
