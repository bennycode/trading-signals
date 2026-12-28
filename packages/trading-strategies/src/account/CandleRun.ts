import {CandleBatcher, ONE_MINUTE_IN_MS} from '@typedtrader/exchange';
import type {Candle, Fill, OneMinuteBatchedCandle, TradingPair} from '@typedtrader/exchange';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import type {AccountLedger, AccountSnapshot} from './AccountLedger.js';
import type {CandleSource, CandleStrategy, Decision, DecisionOutcome, StrategyContext} from './AccountRuntime.js';
import {OrdersAwaitingFill, sessionStateOf} from './fillGrace.js';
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

type Turns = {getStore(): CandleRun | undefined; run<R>(run: CandleRun, step: () => R): R};

let inTurnOf: Turns | undefined;

/**
 * The run whose turn the code is in, so a stop asked for from inside that turn does not wait on it.
 * Loaded on first use, not imported: the docs site bundles this package for the browser, which has no
 * `node:async_hooks`. A browser shim can expose `process` without `getBuiltinModule`. Browser
 * backtests stop a run only from outside its turns, so they do not need to track the active turn.
 */
function turns(): Turns {
  inTurnOf ??=
    typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function'
      ? {getStore: () => undefined, run: (_run, step) => step()}
      : new (process.getBuiltinModule('node:async_hooks').AsyncLocalStorage)<CandleRun>();
  return inTurnOf;
}

/** One candle strategy on one pair: warmed up, listening to the pair's minutes, and hearing its fills. */
export class CandleRun {
  readonly #host: RunHost;
  readonly #id: string;
  readonly #pair: TradingPair;
  readonly #source: CandleSource;
  readonly #strategy: CandleStrategy;
  readonly #awaiting = new OrdersAwaitingFill([]);
  /** Fills on the pair not yet handed to the strategy, kept until one is, so none is ever dropped. */
  readonly #undelivered: Fill[] = [];
  /** Undoes the candle subscription; the fill subscription outlives it until the run is done. */
  readonly #stopCandles: (() => void)[] = [];
  #stopFills: (() => void) | undefined;
  #stateOf: ((snapshot: AccountSnapshot) => TradingSessionState) | undefined;
  #stopped = false;
  #done = false;
  #finishing: Promise<void> | undefined;
  /** Whether any stop asked for its orders to be cancelled, so a later one asking upgrades an earlier one. */
  #cancelAsked = false;
  /** Whether this start took the pair, rather than finding it its own from an earlier run. */
  #tookPair = false;

  constructor(options: {host: RunHost; id: string; pair: TradingPair; source: CandleSource; strategy: CandleStrategy}) {
    this.#host = options.host;
    this.#id = options.id;
    this.#pair = options.pair;
    this.#source = options.source;
    this.#strategy = options.strategy;
  }

  /** Resolves once warmed up and listening. A pair it took for this run is given back if it cannot get there. */
  async start(): Promise<void> {
    const {ledger} = this.#host;
    await ledger.start();
    // Listening first, so a fill that lands while it starts is kept for it rather than lost.
    this.#stopFills = ledger.onFill(fill => {
      if (fill.pair.asString('/') === this.#pair.asString('/')) {
        this.#undelivered.push(fill);
        void this.#inTurn(() => this.#deliverFills()).catch(error => this.#host.fail(error));
      }
    });
    try {
      await this.#prepare();
    } catch (error) {
      await this.stop();
      // A pair this start took goes back, whatever is held there; one it owned from an earlier run stays.
      if (this.#tookPair && ledger.ownerOf(this.#pair) === this.#id) {
        const others = ledger.ownedBy(this.#id).filter(pair => pair.asString('/') !== this.#pair.asString('/'));
        await ledger.disown(this.#id, new Set(others.map(pair => pair.asString('/')))).catch(() => undefined);
        if (ledger.ownerOf(this.#pair) === undefined) {
          ledger.unfollow(this.#pair);
        }
      }
      throw error;
    }
  }

  /** Runs the step in the strategy's turn, known as this run's while it runs. */
  #inTurn(step: () => Promise<DecisionOutcome>): Promise<DecisionOutcome> {
    return this.#host.inTurn(() => turns().run(this, step));
  }

  async #prepare(): Promise<void> {
    const {ledger, router} = this.#host;
    const [rules, feeRates] = await Promise.all([
      this.#source.getTradingRules(this.#pair),
      this.#source.getFeeRates(this.#pair),
    ]);
    /*
     * Adding a strategy on a pair is the user giving it that pair, with whatever is held there: the
     * position it is to manage may well have been bought by hand. Another strategy's pair is refused.
     */
    // Whose it was is read in the same turn that claims it, so an owner letting go meanwhile is seen.
    await ledger.withInstrument(this.#pair, async turn => {
      this.#tookPair = ledger.ownerOf(this.#pair) !== this.#id;
      await turn.claim(this.#id);
    });
    // Followed from the start, so the orders it left working before a restart are its own again.
    ledger.follow(this.#pair);
    const unknown: string[] = [];
    const reading = await ledger.read();
    if (reading.unread.has(this.#pair.asString('/'))) {
      throw new Error(
        `The open orders on ${this.#pair.asString('/')} could not be read, so strategy "${this.#id}" does not start yet.`
      );
    }
    for (const order of reading.openOrders.get(this.#pair.asString('/')) ?? []) {
      if (await router.placedBy(this.#id, this.#pair, order.id)) {
        this.#awaiting.note([order]);
      } else {
        unknown.push(order.id);
      }
    }
    /*
     * On a pair it did not own, orders it did not place may be its own from before it ran on the
     * runtime, which kept no journal. Working beside them, it could buy twice; cancelling them could
     * take an order placed by hand. Whoever added it decides.
     */
    if (this.#tookPair && unknown.length > 0) {
      throw new Error(
        `${this.#pair.asString('/')} has open orders strategy "${this.#id}" did not place (${unknown.join(', ')}). Cancel them, or wait until they are done, then start it again.`
      );
    }
    await this.#inTurn(async () => {
      await this.#strategy.init?.(this.#host.market, this.#pair);
      this.#stateOf = snapshot =>
        sessionStateOf({awaiting: this.#awaiting, feeRates, now: this.#host.now(), pair: this.#pair, rules, snapshot});
      // Fills that landed while it warmed up reach it now, before its first candle.
      return this.#deliverFills();
    });

    const topic = await this.#source.watchCandles(
      this.#pair,
      ONE_MINUTE_IN_MS,
      new Date(this.#host.now()).toISOString()
    );
    const onCandle = (raw: Candle) => {
      void this.#inTurn(() => this.#onCandle(raw)).catch(error => this.#host.fail(error));
    };
    this.#source.on(topic, onCandle);
    this.#stopCandles.push(() => {
      this.#source.off(topic, onCandle);
      this.#source.unwatchCandles(topic);
    });
  }

  async #onCandle(raw: Candle): Promise<DecisionOutcome> {
    const candle = oneMinute(raw);
    // A fill whose delivery failed is tried again first: the decision below depends on it.
    await this.#deliverFills();
    const stateOf = this.#stateOf;
    if (!stateOf) {
      return [];
    }
    const outcome = await this.#host.decide(
      async context =>
        onlyOn(
          this.#pair,
          await this.#strategy.decide({...context, candle, pair: this.#pair, state: stateOf(context.snapshot)})
        ),
      () => this.#stopped
    );
    this.#awaiting.note(
      outcome.flatMap(({outcomes}) => outcomes.flatMap(result => ('order' in result ? [result.order] : [])))
    );
    return outcome;
  }

  /**
   * Hands the strategy the fills of its own orders, oldest first. One that cannot be handed over, because
   * the account could not be read, stays queued with those after it for the next try.
   */
  async #deliverFills(): Promise<DecisionOutcome> {
    const stateOf = this.#stateOf;
    while (stateOf && this.#undelivered[0]) {
      const fill = this.#undelivered[0];
      // A placement whose answer was lost was never noted; the journal still knows it as the strategy's.
      const ours = this.#awaiting.has(fill) || (await this.#host.router.placedBy(this.#id, this.#pair, fill.order_id));
      const state = ours ? stateOf(await this.#host.ledger.read()) : undefined;
      // Taken off the queue before the strategy has it: a fill it may have counted is never handed over twice.
      this.#undelivered.shift();
      if (state) {
        this.#awaiting.claim(fill);
        this.#host.heard(fill);
        await this.#strategy.onFill?.(fill, state);
      }
    }
    return [];
  }

  /**
   * Stops deciding. With `cancelOpenOrders` it also takes the strategy's orders off the book and gives
   * the pair up, and throws while anything is left there, since a cancel the broker has not confirmed
   * may still fill: asked again, it cancels again. Fills are heard until then.
   *
   * Asked from inside the strategy's own turn, by a strategy ending itself on a fill, it returns at once
   * and finishes once that turn is over: waiting for it there would wait forever.
   */
  stop(options?: {cancelOpenOrders: boolean}): Promise<void> {
    if (this.#done) {
      return Promise.resolve();
    }
    if (!this.#stopped) {
      this.#stopped = true;
      this.#stopCandles.forEach(step => step());
    }
    this.#cancelAsked ||= options?.cancelOpenOrders === true;
    this.#finishing ??= this.#finish()
      .catch((error: unknown) => {
        this.#host.stopFailed(error);
        throw error;
      })
      .finally(() => {
        this.#finishing = undefined;
      });
    if (turns().getStore() === this) {
      void this.#finishing.catch(error => this.#host.fail(error));
      return Promise.resolve();
    }
    return this.#finishing;
  }

  async #finish(): Promise<void> {
    await this.#host.settled();
    // A fill still queued, because reading the account failed, is handed over before the run ends.
    await this.#inTurn(() => this.#deliverFills());
    const {ledger, router} = this.#host;
    // Read after every wait, so a stop that asks to cancel while an earlier one is under way is heard.
    if (this.#cancelAsked) {
      await this.#inTurn(async () => {
        const outcomes = await router.route(this.#id, this.#pair, [], {decidedOn: await ledger.read()});
        if (outcomes.some(result => result.status !== 'cancelled')) {
          throw new Error(`Orders of strategy "${this.#id}" on ${this.#pair.asString('/')} are still being cancelled.`);
        }
        await router.releaseIfIdle(this.#id, this.#pair);
        return [];
      });
    }
    this.#stopFills?.();
    if (ledger.ownerOf(this.#pair) === undefined) {
      ledger.unfollow(this.#pair);
    }
    this.#done = true;
    this.#host.released();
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
