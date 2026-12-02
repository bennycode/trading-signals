import Big from 'big.js';
import {type MomentumBar, type MomentumConfig, type Ranked, rankByMomentum, toUniverse} from './momentumPortfolio.js';

/**
 * Turns a ranking and a set of holdings into the orders that close the gap between them.
 *
 * Kept free of the broker and of the clock so it can be tested: the caller fetches bars, reads
 * positions and places what comes back.
 *
 * It decides the live orders only. `simulateMomentumPortfolio` carries its own copy of this
 * arithmetic, and the two have drifted: the simulation has no dust filter, no order cap and no
 * refusal, it sizes buys from equity rather than from settled cash, and it both places and honours
 * the protective floors that the live path does not place at all. Its figures therefore describe a
 * strategy slightly better than the one that trades, so they are not the ones to judge this path by.
 *
 * `replayIntervalStrategy` measures this path instead, by driving the strategy that calls it through
 * history. The gap between the two numbers is what the live path currently gives up.
 */

export interface Holding {
  /** Last traded price, for valuing the position. */
  price: Big;
  size: Big;
  symbol: string;
}

export type RebalanceOrder =
  | {kind: 'sell'; reason: 'left the ranking' | 'trim to target'; size: Big; symbol: string}
  | {kind: 'buy'; reason: 'entered the ranking' | 'top up to target'; size: Big; symbol: string};

export interface RebalancePlan {
  /** Why the plan is empty, when it is. */
  refusal?: string;
  floors: Map<string, Big>;
  orders: RebalanceOrder[];
  /** Target value per name. */
  perName: Big;
  target: Ranked[];
}

export interface RebalanceInput {
  config: MomentumConfig;
  /** Account value including cash, which is what the equal weights are computed from. */
  equity: Big;
  holdings: Holding[];
  /** Latest close per symbol, used to size orders. */
  prices: Map<string, Big>;
  target: Ranked[];
}

/**
 * Smallest fraction of a target weight worth trading. A rebalance that moves a position by a
 * fraction of a percent pays a spread for nothing, and at twenty names those crumbs add up to a
 * handful of pointless orders every month.
 */
export const MIN_TRADE_FRACTION = 0.05;

/**
 * The orders that bring the holdings to the ranking, and the floor each held name should rest under.
 *
 * Refuses rather than guesses when the ranking is too short to fill the portfolio: a month where
 * the data arrived incomplete would otherwise concentrate the whole account into whatever few names
 * did rank, which is the opposite of what the sizing is for.
 */
export function planRebalance(input: RebalanceInput): RebalancePlan {
  const {config, equity, holdings, prices, target} = input;
  const empty = {floors: new Map<string, Big>(), orders: [], perName: new Big(0), target};

  if (target.length < config.topN) {
    return {
      ...empty,
      refusal: `Only ${target.length} of ${config.topN} names ranked, so the account would be concentrated into too few. Check the price data before trading.`,
    };
  }
  if (equity.lte(0)) {
    return {...empty, refusal: `Account equity is ${equity.toFixed()}, so there is nothing to allocate.`};
  }

  const wanted = new Map(target.map(entry => [entry.symbol, entry]));
  const held = new Map(holdings.map(holding => [holding.symbol, holding]));
  const perName = equity.div(target.length);
  const orders: RebalanceOrder[] = [];

  for (const holding of holdings) {
    if (!wanted.has(holding.symbol)) {
      orders.push({kind: 'sell', reason: 'left the ranking', size: holding.size, symbol: holding.symbol});
    }
  }

  const floors = new Map<string, Big>();
  for (const entry of target) {
    const price = prices.get(entry.symbol);
    if (price === undefined || price.lte(0)) {
      continue;
    }
    if (config.exit.kind === 'atrFloor') {
      const floor = price.minus(new Big(entry.atr).times(config.exit.atrMultiple));
      if (floor.gt(0)) {
        floors.set(entry.symbol, floor);
      }
    }

    const holding = held.get(entry.symbol);
    const current = holding ? holding.size.times(price) : new Big(0);
    const delta = perName.minus(current);
    /* Below the threshold the drift is left alone rather than paying a spread to shave it. */
    if (delta.abs().lt(perName.times(MIN_TRADE_FRACTION))) {
      continue;
    }

    const size = delta.abs().div(price);
    orders.push(
      delta.gt(0)
        ? {kind: 'buy', reason: holding ? 'top up to target' : 'entered the ranking', size, symbol: entry.symbol}
        : {kind: 'sell', reason: 'trim to target', size, symbol: entry.symbol}
    );
  }

  return {floors, orders, perName, target};
}

/** Ranks a universe assembled from freshly fetched bars, at its newest day. */
export function rankLatest(bySymbol: Map<string, MomentumBar[]>, days: string[], config: MomentumConfig): Ranked[] {
  const universe = toUniverse(bySymbol, days);
  return rankByMomentum(universe, days.length - 1, config).slice(config.skipRanks, config.skipRanks + config.topN);
}
