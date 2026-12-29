import type {AccountStrategy} from '../account/AccountStrategy.js';
import {AtrTrail} from '../strategy-atr-trail/AtrTrail.js';
import {AtrTrailSchema} from '../strategy-atr-trail/atrTrailSchema.js';
import {MomentumPortfolio} from '../strategy-momentum-portfolio/MomentumPortfolio.js';
import {MomentumPortfolioSchema} from '../strategy-momentum-portfolio/momentumPortfolioSchema.js';

/** An account strategy as a host runs it: it reports to its user, and asks for its `state` to be kept. */
export type HostedAccountStrategy = AccountStrategy & {
  onMessage?: (text: string) => void;
  onSave?: () => void;
  readonly state: unknown;
};

type AccountStrategyOptions = {config: unknown; id: string; state?: unknown};

const registry: Record<string, (options: AccountStrategyOptions) => HostedAccountStrategy> = {
  [AtrTrail.NAME]: ({config, id, state}) => new AtrTrail({config: AtrTrailSchema.parse(config ?? {}), id, state}),
  [MomentumPortfolio.NAME]: ({config, id, state}) =>
    new MomentumPortfolio({config: MomentumPortfolioSchema.parse(config ?? {}), id, state}),
};

/** Whether the strategy decides about many instruments at once, so it runs on an account rather than a pair. */
export function isAccountStrategy(name: string): boolean {
  return Object.hasOwn(registry, name);
}

export function createAccountStrategy(name: string, options: AccountStrategyOptions): HostedAccountStrategy {
  const create = Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (!create) {
    throw new Error(`Unknown account strategy "${name}". Available: ${getAccountStrategyNames().join(', ')}`);
  }
  return create(options);
}

export function getAccountStrategyNames(): string[] {
  return Object.keys(registry);
}
