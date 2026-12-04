import {EventEmitter} from 'node:events';
import type {CandleFeed, TradingPair} from '@typedtrader/exchange';
import type {AccountLedger, AccountSnapshot} from './AccountLedger.js';
import type {DesiredOrder, OrderRouter, RouteOutcome} from './OrderRouter.js';

/** What a strategy decides from: one reading of the account, and the market. */
export type StrategyContext = {
  readonly market: Pick<CandleFeed, 'getRecentCandles' | 'getRecentCandlesForPairs'>;
  readonly now: number;
  /** The instruments the strategy owns on the account. */
  readonly owned: readonly TradingPair[];
  readonly snapshot: AccountSnapshot;
};

/**
 * For each instrument the strategy decided about, every order it wants working there; an empty list
 * wants none. An instrument left out keeps the orders it has. Instruments are routed in the order
 * given, so a strategy that sells before it buys lists its sells first.
 */
export type Decision = readonly {readonly orders: readonly DesiredOrder[]; readonly pair: TradingPair}[];

/** What became of each instrument a decision was about. */
export type DecisionOutcome = readonly {readonly outcomes: readonly RouteOutcome[]; readonly pair: TradingPair}[];

/** A strategy that decides about any number of instruments, and is asked to on a clock. */
export type AccountStrategy = {
  /** Unique on the account: it names the strategy in the journal and as an instrument's owner. */
  readonly id: string;
  /** How long after one decision the next is asked for. */
  readonly everyMs: number;
  decide(context: StrategyContext): Promise<Decision>;
  /** Hears what became of a decision, so it can tell its user or remember what is done. */
  onOutcome?(outcome: DecisionOutcome): void;
};

type RuntimeEvents = {
  /** A decision failed, or an order was refused in a way no retry will fix. The strategy keeps running. */
  error: [strategyId: string, error: Error];
};

/**
 * Runs strategies on one account. Each is woken on its own clock, decides from one reading of the
 * {@link AccountLedger}, and has its decision carried out by the {@link OrderRouter}. A strategy's
 * decisions never overlap each other; different strategies meet only in an instrument's turn, so a
 * slow one never holds up another.
 */
export class AccountRuntime extends EventEmitter<RuntimeEvents> {
  readonly #ledger: AccountLedger;
  readonly #router: OrderRouter;
  readonly #market: StrategyContext['market'];
  readonly #now: () => number;
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: {
    ledger: AccountLedger;
    market: StrategyContext['market'];
    now?: () => number;
    router: OrderRouter;
  }) {
    super();
    this.#ledger = options.ledger;
    this.#market = options.market;
    this.#now = options.now ?? Date.now;
    this.#router = options.router;
  }

  /** Starts asking the strategy for decisions, the first one now. Returns the call that stops it. */
  add(strategy: AccountStrategy): () => void {
    if (this.#timers.has(strategy.id)) {
      throw new Error(`A strategy "${strategy.id}" is already running on this account.`);
    }
    let stopped = false;
    const tick = async () => {
      await this.decideOnce(strategy);
      if (!stopped) {
        this.#timers.set(
          strategy.id,
          setTimeout(() => void tick(), strategy.everyMs)
        );
      }
    };
    this.#timers.set(
      strategy.id,
      setTimeout(() => void tick(), 0)
    );
    return () => {
      stopped = true;
      clearTimeout(this.#timers.get(strategy.id));
      this.#timers.delete(strategy.id);
    };
  }

  /**
   * Asks the strategy for one decision and carries it out. Failures are reported as `error` events
   * rather than thrown, so one bad decision never stops the clock.
   */
  async decideOnce(strategy: AccountStrategy): Promise<DecisionOutcome> {
    try {
      await this.#ledger.start();
      const owned = this.#ledger.ownedBy(strategy.id);
      for (const pair of owned) {
        this.#ledger.follow(pair);
      }
      const snapshot = await this.#ledger.read();
      const decision = await strategy.decide({market: this.#market, now: this.#now(), owned, snapshot});

      const outcome: {outcomes: RouteOutcome[]; pair: TradingPair}[] = [];
      for (const {orders, pair} of decision) {
        this.#ledger.follow(pair);
        const outcomes = await this.#router.route(strategy.id, pair, orders);
        outcome.push({outcomes, pair});
        for (const result of outcomes) {
          if (result.status === 'refused') {
            this.emit('error', strategy.id, result.reason);
          }
        }
        if (orders.length === 0) {
          await this.#router.releaseIfIdle(strategy.id, pair);
        }
      }
      strategy.onOutcome?.(outcome);
      return outcome;
    } catch (error) {
      this.emit('error', strategy.id, error instanceof Error ? error : new Error(String(error)));
      return [];
    }
  }
}
