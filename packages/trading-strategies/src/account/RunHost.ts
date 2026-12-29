import type {Fill} from '@typedtrader/exchange';
import type {AccountLedger} from './AccountLedger.js';
import type {Decision, DecisionOutcome, StrategyContext} from './AccountStrategy.js';
import type {OrderRouter} from './OrderRouter.js';

/** What a candle run needs from the runtime it runs on, already bound to the run's strategy. */
export type RunHost = {
  /** Decides in the strategy's turn and carries the decision out, without giving its pair up. */
  decide(decide: (context: StrategyContext) => Promise<Decision>, stopped: () => boolean): Promise<DecisionOutcome>;
  fail(error: unknown): void;
  heard(fill: Fill): void;
  inTurn(step: () => Promise<DecisionOutcome>): Promise<DecisionOutcome>;
  ledger: AccountLedger;
  market: StrategyContext['market'];
  now: () => number;
  /** Called once the run has stopped for good, which frees its id for another run. */
  released(): void;
  /** Called when a stop could not finish, e.g. because a cancel was not confirmed; it may be asked again. */
  stopFailed(error: unknown): void;
  router: OrderRouter;
  settled(): Promise<void>;
};
