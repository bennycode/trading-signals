import {EventEmitter} from 'node:events';
import {CandleBatcher, ONE_MINUTE_IN_MS} from '@typedtrader/exchange';
import type {Broker, Candle, CandleFeed, Fill, OneMinuteBatchedCandle, TradingPair} from '@typedtrader/exchange';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import type {AccountLedger, AccountSnapshot} from './AccountLedger.js';
import {OrdersAwaitingFill, sessionStateOf} from './candleRun.js';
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
   * A decision failed, an instrument could not be routed, or an order was refused in a way no retry
   * will fix. The strategy keeps running. Not named `error`, which Node throws when nobody listens.
   */
  failure: [strategyId: string, error: Error];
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
    let stopped = false;
    const cleanup: (() => void)[] = [() => this.#running.delete(id)];
    /*
     * Asked to cancel, it cancels every time it is called until nothing of the strategy is left on the
     * book, and throws while something is: a cancel the broker has not confirmed may still fill.
     */
    const stop = async (options?: {cancelOpenOrders: boolean}) => {
      if (!stopped) {
        stopped = true;
        cleanup.forEach(step => step());
      }
      await this.settled(id);
      if (options?.cancelOpenOrders) {
        const outcome = await this.#inTurn(id, () =>
          this.#decide(
            {id},
            () => [{orders: [], pair}],
            () => false
          )
        );
        const left = outcome.flatMap(({outcomes}) => outcomes).filter(result => result.status !== 'cancelled');
        if (left.length > 0) {
          throw new Error(`Orders of strategy "${id}" on ${pair.asString('/')} are still being cancelled.`);
        }
      }
      if (this.#ledger.ownerOf(pair) === undefined) {
        this.#ledger.unfollow(pair);
      }
    };
    await this.#ledger.start().catch(async (error: unknown) => {
      await stop();
      throw error;
    });
    const ownedBefore = this.#ledger.ownerOf(pair);
    try {
      const [rules, feeRates] = await Promise.all([source.getTradingRules(pair), source.getFeeRates(pair)]);
      /*
       * Adding a strategy on a pair is the user giving it that pair, with whatever is held there: the
       * position it is to manage may well have been bought by hand. Another strategy's pair is refused.
       */
      await this.#ledger.claim(pair, id);
      // Followed from the start, so the orders it left working before a restart are its own again.
      this.#ledger.follow(pair);
      const awaiting = new OrdersAwaitingFill([]);
      const stateOf = (snapshot: AccountSnapshot) =>
        sessionStateOf({awaiting, feeRates, now: this.#now(), pair, rules, snapshot});
      // The orders it left working before a restart are the ones the journal says it placed.
      for (const order of (await this.#ledger.read()).openOrders.get(pair.asString('/')) ?? []) {
        if (await this.#router.placedBy(id, pair, order.id)) {
          awaiting.note([order]);
        }
      }

      // Listening before warming up, so a fill that lands meanwhile waits its turn rather than being lost.
      cleanup.push(
        this.#ledger.onFill(fill => {
          if (fill.pair.asString('/') !== pair.asString('/')) {
            return;
          }
          // Claimed in turn: a market order can fill before the decision that placed it has noted it.
          void this.#inTurn(id, async () => {
            // A placement whose answer was lost was never noted; the journal still knows it as the strategy's.
            if (awaiting.claim(fill) || (await this.#router.placedBy(id, pair, fill.order_id))) {
              this.emit('fill', id, fill);
              await strategy.onFill?.(fill, stateOf(await this.#ledger.read()));
            }
            return [];
          }).catch(error => this.#fail(id, error));
        })
      );
      await this.#inTurn(id, async () => {
        await strategy.init?.(this.#market, pair);
        return [];
      });

      const topic = await source.watchCandles(pair, ONE_MINUTE_IN_MS, new Date(this.#now()).toISOString());
      const onCandle = (raw: Candle) => {
        void this.#inTurn(id, async () => {
          const candle = oneMinute(raw);
          const outcome = await this.#decide(
            {id, onOutcome: outcome => strategy.onOutcome?.(outcome)},
            async context =>
              onlyOn(pair, await strategy.decide({...context, candle, pair, state: stateOf(context.snapshot)})),
            () => stopped
          );
          awaiting.note(
            outcome.flatMap(({outcomes}) => outcomes.flatMap(result => ('order' in result ? [result.order] : [])))
          );
          return outcome;
        }).catch(error => this.#fail(id, error));
      };
      source.on(topic, onCandle);
      cleanup.push(() => {
        source.off(topic, onCandle);
        source.unwatchCandles(topic);
      });
    } catch (error) {
      await stop();
      // A pair it took just now is given back; one it owned before, from an earlier run, stays its own.
      if (ownedBefore === undefined && this.#ledger.ownerOf(pair) === id) {
        await this.#ledger.releaseIfIdle(pair, id).catch(() => undefined);
      }
      throw error;
    }
    return stop;
  }

  /** Resolves once no decision of the strategy is under way, so a stopped one has truly stopped. */
  async settled(strategyId: string): Promise<void> {
    await this.#turns.get(strategyId);
  }

  /** Forgets a strategy removed for good, after any decision of it still under way. */
  async remove(strategyId: string): Promise<void> {
    await this.settled(strategyId);
    await this.#router.forget(strategyId);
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
    strategy: Pick<AccountStrategy, 'id' | 'onOutcome'>,
    decide: (context: StrategyContext) => Promise<Decision> | Decision,
    stopped: () => boolean
  ): Promise<DecisionOutcome> {
    if (stopped()) {
      return [];
    }
    try {
      await this.#ledger.start();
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
          outcome.push({outcomes: await this.#route(strategy.id, pair, orders, stopped, snapshot), pair});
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

  async #route(
    strategyId: string,
    pair: TradingPair,
    orders: readonly DesiredOrder[],
    stopped: () => boolean,
    decidedOn: AccountSnapshot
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
        this.#fail(strategyId, result.reason);
      }
    }
    if (orders.length === 0) {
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
    // A listener that throws must not take the decision, or the clock, down with it.
    try {
      this.emit('failure', strategyId, error instanceof Error ? error : new Error(String(error)));
    } catch {
      /* The failure was reported; what the listener did with it is its own concern. */
    }
  }
}

/** Strategies decide on one-minute candles; a feed that sends anything else is a wiring mistake. */
function oneMinute(raw: Candle): OneMinuteBatchedCandle {
  const candle = CandleBatcher.isBatchedCandle(raw) ? raw : CandleBatcher.toBatchedCandle(raw);
  if (!CandleBatcher.isOneMinuteCandle(candle)) {
    throw new Error(`Strategies decide on 1-minute candles, but received one of ${candle.sizeInMillis} ms.`);
  }
  return candle;
}

/** A candle strategy trades the pair it was given, and nothing else. */
function onlyOn(pair: TradingPair, decision: Decision): Decision {
  const elsewhere = decision.filter(entry => entry.pair.asString('/') !== pair.asString('/'));
  if (elsewhere.length > 0) {
    throw new Error(
      `A candle strategy on ${pair.asString('/')} decided about ${elsewhere.map(entry => entry.pair.asString('/')).join(', ')}.`
    );
  }
  return decision;
}
