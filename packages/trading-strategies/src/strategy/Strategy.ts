import Big from 'big.js';
import type {MarketDataSource, OneMinuteBatchedCandle, TradingPair} from '@typedtrader/exchange';
import type {CandleContext, CandleStrategy, Decision, DecisionOutcome} from '../account/AccountStrategy.js';
import type {OrderAdvice, TradingSessionState} from '../trader/index.js';
import {createPersistingProxy, replaceContents} from './createPersistingProxy.js';
import type {MarketType} from './MarketType.js';
import {withExpectedPrice} from './withExpectedPrice.js';

/** The state Proxy only persists top-level assignments, so nested writes have to go through {@link setState}. */
export abstract class Strategy implements CandleStrategy {
  static NAME: string;

  /**
   * Market regimes the strategy is designed to operate in. Subclasses should
   * override this with the regime(s) that match their logic. An empty array
   * means the strategy has not been categorized.
   */
  static marketTypes: readonly MarketType[] = [];

  latestAdvice: OrderAdvice | undefined = undefined;
  lastBatchedCandle: OneMinuteBatchedCandle | undefined = undefined;

  /** Called automatically whenever `state` or `config` changes. Set by the runtime (e.g., StrategyMonitor). */
  onSave?: () => void;

  /**
   * Called when the strategy signals it is terminally done (e.g. after a kill-switch
   * has fully exited the position). Set by the runtime (e.g., StrategyMonitor) to trigger
   * session teardown and persistence cleanup. May be an async function — the return
   * value is intentionally fire-and-forget at every current call site.
   */
  onFinish?: () => void | Promise<void>;

  /**
   * Set by the runtime (e.g. `StrategyMonitor`), which forwards each call to the user. Strategies
   * are responsible for not being chatty: every call reaches the user.
   */
  onMessage?: ((text: string) => void) | undefined;

  #_state: Record<string, unknown> | null = null;
  get state(): Record<string, unknown> | null {
    return this.#_state;
  }
  set state(value: Record<string, unknown> | null) {
    this.#_state = value;
    this.onSave?.();
  }

  #_config: Record<string, unknown> | null = null;
  get config(): Record<string, unknown> | null {
    return this.#_config;
  }
  set config(value: Record<string, unknown> | null) {
    this.#_config = value;
    this.onSave?.();
  }

  readonly #proxiedState: Record<string, unknown> | null = null;
  readonly #proxiedConfig: Record<string, unknown> | null = null;
  readonly #stateTarget: Record<string, unknown> | null = null;

  constructor(options?: {state?: Record<string, unknown>; config?: Record<string, unknown>}) {
    if (options?.state) {
      this.#stateTarget = options.state;
      this.#proxiedState = createPersistingProxy(options.state, snapshot => {
        this.state = snapshot;
      });
      this.state = {...options.state};
    }
    if (options?.config) {
      this.#proxiedConfig = createPersistingProxy(options.config, snapshot => {
        this.config = snapshot;
      });
      this.config = {...options.config};
    }
  }

  async init(_market: Pick<MarketDataSource, 'getRecentCandles'>, _pair: TradingPair): Promise<void> {}

  async onCandle(candle: OneMinuteBatchedCandle, state: TradingSessionState): Promise<OrderAdvice | void> {
    this.lastBatchedCandle = candle;
    const advice = await this.processCandle(candle, state);
    this.latestAdvice = advice ?? undefined;
    return advice;
  }

  /**
   * The order the candle advises, in the strategy's one slot. Advising nothing keeps whatever is
   * working; an order already working for the same advice is kept rather than sent again.
   */
  async decide({candle, pair, state}: CandleContext): Promise<Decision> {
    const advice = await this.onCandle(candle, state);
    return advice ? [{orders: [{advice: withExpectedPrice(advice, candle.close), slot: 'order'}], pair}] : [];
  }

  /** Tells the user why an order went out, once it did. */
  onOutcome(outcome: DecisionOutcome): void {
    const placed = outcome.some(({outcomes}) => outcomes.some(result => result.status === 'placed'));
    if (placed && this.latestAdvice?.reason) {
      this.onMessage?.(this.latestAdvice.reason);
    }
  }

  /**
   * Adopts a persisted snapshot, e.g. after a restart. Restoring is not a change worth
   * persisting again, so it deliberately does not trigger a save.
   */
  restoreState(persisted: Record<string, unknown>): void {
    this.#_state = persisted;
    this.#adoptSnapshot(persisted);
  }

  /** Merges `patch` into the state. Writes bypass the Proxy, so a multi-key patch persists once. */
  setState<T extends Record<string, unknown>>(patch: Partial<T>): void {
    const snapshot = this.state;
    if (!snapshot) {
      throw new Error('No state to update. Pass {state} to the Strategy constructor or call restoreState() first.');
    }

    const next = {...snapshot, ...patch};
    this.#adoptSnapshot(next);
    this.state = next;
  }

  /**
   * Strategies read their state through the Proxy, which hands out the object the Proxy wraps
   * rather than the persisted snapshot. Writing a snapshot therefore has to reach that object as
   * well, or a strategy keeps reading the values it started with and stale keys come back.
   */
  #adoptSnapshot(snapshot: Record<string, unknown>): void {
    if (!this.#stateTarget) {
      return;
    }

    replaceContents(this.#stateTarget, snapshot);
  }

  /**
   * Whether the available base balance is large enough to place an order. Anything below
   * the exchange's minimum order size (`base_min_size`) is unsellable dust, so for
   * position/exit purposes it counts as no position. Gating on this threshold rather than
   * `> 0` stops a tiny residue left after a fill from being treated as an open position.
   */
  protected hasSellablePosition(state: TradingSessionState) {
    return state.baseBalance.gte(new Big(state.tradingRules.base_min_size));
  }

  protected getProxiedState<T extends Record<string, unknown>>(): T {
    if (!this.#proxiedState) {
      throw new Error('No state was provided to super(). Pass { state: ... } to the Strategy constructor.');
    }
    return this.#proxiedState as T;
  }

  protected getProxiedConfig<T extends Record<string, unknown>>(): T {
    if (!this.#proxiedConfig) {
      throw new Error('No config was provided to super(). Pass { config: ... } to the Strategy constructor.');
    }
    return this.#proxiedConfig as T;
  }

  protected abstract processCandle(
    candle: OneMinuteBatchedCandle,
    state: TradingSessionState
  ): Promise<OrderAdvice | void>;
}
