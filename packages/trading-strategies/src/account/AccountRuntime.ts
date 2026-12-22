import {EventEmitter} from 'node:events';
import type {Broker, CandleFeed, Fill, OneMinuteBatchedCandle, TradingPair} from '@typedtrader/exchange';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import type {AccountLedger, AccountSnapshot} from './AccountLedger.js';
import {CandleRun} from './CandleRun.js';
import type {DesiredOrder, OrderRouter, RouteOutcome} from './OrderRouter.js';
import {handPlacedStop} from './routing.js';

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
  /**
   * Instruments the user gave the strategy, positions held by hand included, as adding a candle
   * strategy on a pair gives it that pair. Each is claimed before a decision while nobody owns it and
   * nothing is working on it: an order placed by hand would sell or buy beside the strategy's own.
   */
  readonly takes?: readonly TradingPair[];
  /**
   * The slot a stop placed by hand under one of {@link takes} is taken over into, for a strategy that
   * exists to manage that stop. Without it, such a stop keeps the instrument from being claimed.
   */
  readonly stopSlot?: string;
  decide(context: StrategyContext): Promise<Decision>;
  /** Hears what became of a decision, so it can tell its user or remember what is done. */
  onOutcome?(outcome: DecisionOutcome): Promise<void> | void;
};

/** What a candle strategy decides from: its instrument's newest minute, and what it holds there. */
export type CandleContext = StrategyContext & {
  readonly candle: OneMinuteBatchedCandle;
  readonly pair: TradingPair;
  readonly state: TradingSessionState;
};

/**
 * A strategy that trades one instrument and decides on each closed minute of it. It hears the fills of
 * its own orders, which is how it learns what a position cost.
 */
export type CandleStrategy = {
  /** Runs once before the first candle, with the history the strategy warms up on. */
  init?(market: StrategyContext['market'], pair: TradingPair): Promise<void>;
  decide(context: CandleContext): Promise<Decision>;
  onFill?(fill: Fill, state: TradingSessionState): Promise<void>;
  onOutcome?(outcome: DecisionOutcome): Promise<void> | void;
};

/** Where a candle strategy's minutes come from, and the rules and fees of its instrument. */
export type CandleSource = Pick<Broker, 'getFeeRates' | 'getTradingRules' | 'off' | 'on'> &
  Pick<CandleFeed, 'unwatchCandles' | 'watchCandles'>;

type RuntimeEvents = {
  /**
   * A decision failed or an instrument could not be routed. The strategy keeps running, since the
   * next decision may succeed. Not named `error`, which Node throws when nobody listens.
   */
  failure: [strategyId: string, error: Error];
  /** An order was refused in a way no retry will fix. The strategy keeps running unless told to stop. */
  refused: [strategyId: string, error: Error];
  /** A candle strategy heard the fill of one of its orders. */
  fill: [strategyId: string, fill: Fill];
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
  readonly #candles: CandleSource | undefined;
  readonly #now: () => number;
  readonly #running = new Set<string>();
  /** Who waits for a candle run to have stopped for good, by its strategy id. */
  readonly #stopping = new Map<string, PromiseWithResolvers<void>[]>();
  /** Each strategy's decisions, one after the other, whether scheduled or asked for directly. */
  readonly #turns = new Map<string, Promise<unknown>>();

  constructor(options: {
    /** Needed only to run candle strategies. */
    candles?: CandleSource;
    ledger: AccountLedger;
    market: StrategyContext['market'];
    now?: () => number;
    router: OrderRouter;
  }) {
    super();
    this.#candles = options.candles;
    this.#ledger = options.ledger;
    this.#market = options.market;
    this.#now = options.now ?? Date.now;
    this.#router = options.router;
  }

  /** Starts asking the strategy for decisions, the first one now. Returns the call that stops it. */
  add(strategy: AccountStrategy): () => void {
    if (this.#running.has(strategy.id)) {
      throw new Error(`A strategy "${strategy.id}" is already running on this account.`);
    }
    this.#running.add(strategy.id);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      // A decision still queued when the run is stopped is not asked for.
      await this.#inTurn(strategy.id, () =>
        this.#decide(
          strategy,
          context => strategy.decide(context),
          () => stopped
        )
      ).catch(() => undefined);
      if (!stopped) {
        timer = setTimeout(() => void tick(), strategy.everyMs);
      }
    };
    timer = setTimeout(() => void tick(), 0);
    // Stops only this run, however often it is called, even once the strategy was added again.
    return () => {
      if (stopped) {
        return;
      }
      stopped = true;
      clearTimeout(timer);
      this.#running.delete(strategy.id);
    };
  }

  /**
   * Starts deciding for the strategy on each closed minute of its instrument. Resolves once it is
   * warmed up and listening, and throws when it cannot get there. Returns the call that stops it,
   * which with `cancelOpenOrders` also takes the strategy's orders off the book.
   */
  async addOnCandles(
    strategy: CandleStrategy,
    run: {
      /** Unique on the account: it names the strategy in the journal and as an instrument's owner. */
      id: string;
      pair: TradingPair;
    }
  ): Promise<(options?: {cancelOpenOrders: boolean}) => Promise<void>> {
    const {id, pair} = run;
    const source = this.#candles;
    if (!source) {
      throw new Error(`Strategy "${id}" decides on candles, and this runtime was given no candle source.`);
    }
    if (this.#running.has(id)) {
      throw new Error(`A strategy "${id}" is already running on this account.`);
    }
    this.#running.add(id);
    const candleRun = new CandleRun({
      host: {
        decide: (decide, stopped) =>
          this.#decide({id, onOutcome: outcome => strategy.onOutcome?.(outcome)}, decide, stopped, {keepOwned: true}),
        fail: error => this.#fail(id, error),
        heard: fill => this.emit('fill', id, fill),
        inTurn: step => this.#inTurn(id, step),
        ledger: this.#ledger,
        market: this.#market,
        now: this.#now,
        released: () => {
          this.#running.delete(id);
          this.#stopping.get(id)?.forEach(waiter => waiter.resolve());
          this.#stopping.delete(id);
        },
        router: this.#router,
        settled: () => this.settled(id),
        stopFailed: error => {
          this.#stopping.get(id)?.forEach(waiter => waiter.reject(error));
          this.#stopping.delete(id);
        },
      },
      id,
      pair,
      source,
      strategy,
    });
    try {
      await candleRun.start();
    } catch (error) {
      this.#running.delete(id);
      throw error;
    }
    // The id stays taken until the run has stopped for good, and a stopped run's handle does nothing.
    return options => candleRun.stop(options);
  }

  /**
   * Resolves once the candle run of the strategy has stopped for good, its orders cancelled if it was
   * asked to cancel them, and rejects when the stop under way could not finish. A stop asked for from
   * inside the strategy's own turn returns before either.
   */
  stopped(strategyId: string): Promise<void> {
    if (!this.#running.has(strategyId)) {
      return Promise.resolve();
    }
    const waiter = Promise.withResolvers<void>();
    this.#stopping.set(strategyId, [...(this.#stopping.get(strategyId) ?? []), waiter]);
    return waiter.promise;
  }

  /** Resolves once no decision of the strategy is under way, so a stopped one has truly stopped. */
  async settled(strategyId: string): Promise<void> {
    await this.#turns.get(strategyId);
  }

  /**
   * Removes for good a candle strategy that is not running, e.g. one that failed to start: its orders
   * on the pair come off the book first, since its journal still names them and nothing else would
   * cancel them. Throws while any is still being cancelled, so it can be asked again.
   */
  async clear(strategyId: string, pair: TradingPair): Promise<void> {
    await this.#ledger.start();
    /*
     * With no order of its own there, or on a pair another strategy owns, there is nothing to cancel,
     * only to forget: no broker is asked, so a pair it could never trade does not keep it from going.
     */
    const owner = this.#ledger.ownerOf(pair);
    if ((owner !== undefined && owner !== strategyId) || !(await this.#router.journals(strategyId, pair))) {
      await this.remove(strategyId);
      return;
    }
    const outcomes = await this.#router.route(strategyId, pair, [], {decidedOn: await this.#ledger.read()});
    if (outcomes.some(result => result.status !== 'cancelled')) {
      throw new Error(`Orders of strategy "${strategyId}" on ${pair.asString('/')} are still being cancelled.`);
    }
    await this.remove(strategyId);
  }

  /** Forgets a strategy removed for good, after any decision of it still under way. */
  async remove(strategyId: string): Promise<void> {
    await this.settled(strategyId);
    const owned = this.#ledger.ownedBy(strategyId);
    await this.#router.forget(strategyId);
    // Its pairs nobody owns now are no longer read on every snapshot.
    for (const pair of owned) {
      if (this.#ledger.ownerOf(pair) === undefined) {
        this.#ledger.unfollow(pair);
      }
    }
  }

  /**
   * Asks the strategy for one decision and carries it out, after any decision of the same strategy
   * still under way. Failures are reported as `failure` events rather than thrown, so one bad
   * decision never stops the clock.
   */
  decideOnce(strategy: AccountStrategy): Promise<DecisionOutcome> {
    return this.#inTurn(strategy.id, () =>
      this.#decide(
        strategy,
        context => strategy.decide(context),
        () => false
      )
    );
  }

  #inTurn(strategyId: string, step: () => Promise<DecisionOutcome>): Promise<DecisionOutcome> {
    const previous = this.#turns.get(strategyId) ?? Promise.resolve();
    const next = previous.then(step, step);
    // The queue goes on after a turn that failed, so one failure never silences the strategy.
    const tail = next.catch(() => undefined);
    this.#turns.set(strategyId, tail);
    void tail.then(() => {
      if (this.#turns.get(strategyId) === tail) {
        this.#turns.delete(strategyId);
      }
    });
    return next;
  }

  /** `stopped` is asked right before the strategy decides, so a stop during the reading is honoured. */
  async #decide(
    strategy: Pick<AccountStrategy, 'id' | 'onOutcome' | 'stopSlot' | 'takes'>,
    decide: (context: StrategyContext) => Promise<Decision> | Decision,
    stopped: () => boolean,
    options: {keepOwned?: boolean} = {}
  ): Promise<DecisionOutcome> {
    if (stopped()) {
      return [];
    }
    try {
      await this.#ledger.start();
      for (const pair of strategy.takes ?? []) {
        if (stopped()) {
          return [];
        }
        // One instrument that cannot be read keeps only itself from being taken, not the decision.
        await this.#take(strategy, pair).catch(error => this.#fail(strategy.id, error));
      }
      const owned = this.#ledger.ownedBy(strategy.id);
      for (const pair of owned) {
        this.#ledger.follow(pair);
      }
      const snapshot = await this.#ledger.read();
      if (stopped()) {
        return [];
      }
      const decision = await decide({market: this.#market, now: this.#now(), owned, snapshot});
      // Routed twice from one reading, the second route could not tell a fill it saw from one it did not.
      const instruments = decision.map(({pair}) => pair.asString('/'));
      if (new Set(instruments).size !== instruments.length) {
        throw new Error(`A decision names each instrument once, but ${instruments.join(', ')} repeats one.`);
      }

      const outcome: {outcomes: RouteOutcome[]; pair: TradingPair}[] = [];
      for (const {orders, pair} of decision) {
        // Stopped while deciding: what is left of the decision is not carried out.
        if (stopped()) {
          break;
        }
        /*
         * One instrument that cannot be routed does not keep the rest of the decision from happening.
         * Wanting nothing on an instrument it does not own leaves it alone, rather than claiming it.
         */
        if (orders.length === 0 && this.#ledger.ownerOf(pair) !== strategy.id) {
          continue;
        }
        try {
          outcome.push({outcomes: await this.#route(strategy.id, pair, orders, stopped, snapshot, options), pair});
        } catch (error) {
          this.#fail(strategy.id, error);
        }
      }
      // What the strategy does with the outcome is its own business; the orders happened either way.
      try {
        await strategy.onOutcome?.(outcome);
      } catch (error) {
        this.#fail(strategy.id, error);
      }
      return outcome;
    } catch (error) {
      this.#fail(strategy.id, error);
      return [];
    }
  }

  async #take({id, stopSlot}: Pick<AccountStrategy, 'id' | 'stopSlot'>, pair: TradingPair): Promise<void> {
    if (this.#ledger.ownerOf(pair) !== undefined) {
      return;
    }
    // What works on it is read in the turn that claims it, so nothing is placed on it meanwhile.
    await this.#ledger.withInstrument(pair, async turn => {
      const reading = await turn.read();
      const instrument = pair.asString('/');
      const byHand = stopSlot === undefined ? undefined : handPlacedStop(reading, pair);
      if (stopSlot !== undefined && byHand) {
        // Before the claim: owned but not in the journal, the stop would get a second one beside it.
        await this.#router.adopt(id, pair, stopSlot, byHand);
        await turn.claim(id);
      } else if (!reading.unread.has(instrument) && (reading.openOrders.get(instrument) ?? []).length === 0) {
        await turn.claim(id);
      }
    });
  }

  async #route(
    strategyId: string,
    pair: TradingPair,
    orders: readonly DesiredOrder[],
    stopped: () => boolean,
    decidedOn: AccountSnapshot,
    options: {keepOwned?: boolean}
  ): Promise<RouteOutcome[]> {
    let outcomes: RouteOutcome[];
    try {
      outcomes = await this.#router.route(strategyId, pair, orders, {decidedOn, stillWanted: () => !stopped()});
    } finally {
      // Followed once owned, so its orders are in every reading from now on.
      if (this.#ledger.ownerOf(pair) !== undefined) {
        this.#ledger.follow(pair);
      }
    }
    // A route skipped because the strategy was stopped changes nothing, ownership included.
    if (stopped()) {
      return outcomes;
    }
    for (const result of outcomes) {
      if (result.status === 'refused') {
        this.#report('refused', strategyId, result.reason);
      }
    }
    // A candle strategy wanting nothing on its pair for now still has it; it gives it up when it stops.
    if (orders.length === 0 && !options.keepOwned) {
      // A failed release is reported on its own, so the cancels the route did are still heard about.
      try {
        await this.#router.releaseIfIdle(strategyId, pair);
        if (this.#ledger.ownerOf(pair) === undefined) {
          this.#ledger.unfollow(pair);
        }
      } catch (error) {
        this.#fail(strategyId, error);
      }
    }
    return outcomes;
  }

  #fail(strategyId: string, error: unknown): void {
    this.#report('failure', strategyId, error);
  }

  #report(event: 'failure' | 'refused', strategyId: string, error: unknown): void {
    // A listener that throws must not take the decision, or the clock, down with it.
    try {
      this.emit(event, strategyId, error instanceof Error ? error : new Error(String(error)));
    } catch {
      /* The failure was reported; what the listener did with it is its own concern. */
    }
  }
}
