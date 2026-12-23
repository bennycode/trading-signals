import {TradingPair} from '@typedtrader/exchange';
import {createAccountStrategy, isAccountStrategy} from 'trading-strategies';
import {ACCOUNT_WIDE} from '../command/strategy/pairLabel.js';
import type {Strategy as TradingStrategy} from 'trading-strategies';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {Strategy, type StrategyAttributes} from '../database/models/Strategy.js';
import {logger} from '../logger.js';
import {createAccountServices, strategiesWithOrders, type AccountServices} from './accountServices.js';
import type {PlatformDispatcher} from './PlatformDispatcher.js';
import {restoreStrategy} from './restoreStrategy.js';
import {errorMessage, fillMessage, finishMessage, strategyMessage, unconfirmedStop} from './strategyMessages.js';

interface ActiveSession {
  accountId: number;
  /** Both kinds run on their account's runtime, so they share one reader and one writer of the broker. */
  kind: 'account' | 'candles';
  /** Writes the strategy's state and config to its row. */
  persist: () => void;
  status: Exclude<StrategyStatus, 'starting' | 'stopped'>;
  strategyId: number;
  /** Tears the session down, whichever way the strategy is driven. */
  stop: (options: {cancelOpenOrders: boolean}) => Promise<void>;
}

/** `stuck` stopped on an error, but its orders could not be confirmed cancelled and may still be live. */
export type StrategyStatus = 'running' | 'starting' | 'stopped' | 'stuck';

/** Pino log message used when a session surfaces an unrecoverable error. Exported for tests. */
export const STRATEGY_ERROR_LOG_MESSAGE = 'Strategy error';

export class StrategyMonitor {
  readonly #dispatcher: PlatformDispatcher;
  readonly #removingAccounts: ReadonlySet<number>;
  readonly #sessions: Map<number, ActiveSession> = new Map();
  readonly #accounts: Map<number, AccountServices> = new Map();
  /** Accounts restarting on new keys, by id: a strategy starting on one waits, to join the new runtime. */
  readonly #restarting: Map<number, Promise<void>> = new Map();
  /** Strategies being removed, which a restart of their account must not start again. */
  readonly #removing: Set<number> = new Set();
  /** Strategies being stopped after an error, so an error that repeats stops them only once. */
  readonly #failing: Set<number> = new Set();
  /** Strategies still starting, by id, with their account: its runtime is in use while they start. */
  readonly #starting: Map<number, {accountId: number; done: Promise<unknown>}> = new Map();

  constructor(dispatcher: PlatformDispatcher, removingAccounts: ReadonlySet<number> = new Set()) {
    this.#dispatcher = dispatcher;
    this.#removingAccounts = removingAccounts;
  }

  /**
   * Start all persisted strategies. Call once on application startup.
   */
  async start(): Promise<void> {
    const rows = Strategy.findAllOrderedById();
    for (const row of rows) {
      try {
        await this.subscribeToStrategy(row);
        if (this.#sessions.has(row.id) && !this.#removingAccounts.has(row.accountId)) {
          await this.#tell(row, `Strategy "${row.id}" started.`);
        }
      } catch (error) {
        logger.error({err: error, strategyId: row.id, strategyName: row.strategyName}, 'Failed to start strategy');
      }
    }
  }

  /**
   * Stop all active strategy sessions.
   */
  async stop(): Promise<void> {
    for (const active of this.#sessions.values()) {
      await active.stop({cancelOpenOrders: false});
    }
    this.#sessions.clear();
    for (const accountId of [...this.#accounts.keys()]) {
      await this.#closeAccount(accountId);
    }
  }

  /** A strategy's row stays when it stops on an error, so the row alone does not tell whether it trades. */
  statusOf(strategyId: number): StrategyStatus {
    return this.#starting.has(strategyId) ? 'starting' : (this.#sessions.get(strategyId)?.status ?? 'stopped');
  }

  /** Starts a persisted strategy row on its account's runtime. */
  async subscribeToStrategy(row: StrategyAttributes): Promise<void> {
    const restarting = this.#restarting.get(row.accountId);
    if (!restarting) {
      return this.#subscribe(row);
    }
    await restarting;
    // Read again after the wait: it may have been removed, or changed, meanwhile.
    const fresh = Strategy.findByPk(row.id);
    if (fresh && !this.#removing.has(row.id)) {
      await this.#subscribe(fresh);
    }
  }

  async #subscribe(row: StrategyAttributes): Promise<void> {
    if (this.#removingAccounts.has(row.accountId) || this.#sessions.has(row.id) || this.#starting.has(row.id)) {
      return;
    }

    const account = Account.findByPk(row.accountId);
    if (!account) {
      logger.warn({accountId: row.accountId, strategyId: row.id}, 'Account not found for strategy');
      return;
    }

    if (isAccountStrategy(row.strategyName)) {
      this.#sessions.set(row.id, {
        ...this.#driveOnAccount(row, account),
        accountId: account.id,
        kind: 'account',
        status: 'running',
        strategyId: row.id,
      });
      logger.info({strategyId: row.id, strategyName: row.strategyName, trigger: 'account'}, 'Started strategy');
      return;
    }

    const done = this.#subscribePair(row, account);
    this.#starting.set(row.id, {accountId: account.id, done: done.catch(() => undefined)});
    try {
      await done;
    } catch (error) {
      this.#starting.delete(row.id);
      await this.#closeAccountIfIdle(account.id);
      // Told whoever added it, at start-up or by a command, since a row that does not run looks like one that does.
      await this.#tell(row, errorMessage(row, error, 'could not start'));
      throw error;
    }
    this.#starting.delete(row.id);
  }

  async #subscribePair(row: StrategyAttributes, account: AccountAttributes): Promise<void> {
    const strategy = restoreStrategy(row);

    // Wire up auto-persistence via onSave (after restore, before start)
    let pendingSave = false;
    strategy.onSave = () => {
      if (pendingSave) {
        return;
      }
      pendingSave = true;
      queueMicrotask(() => {
        pendingSave = false;
        this.#persistStrategy(row.id, strategy);
      });
    };

    /*
     * Removed once it says it is done (e.g. the kill-switch sell has fully filled), with its orders
     * cancelled. Wired before it starts, since a fill heard while it warms up may be its last.
     */
    const started = Promise.withResolvers<ActiveSession['stop']>();
    strategy.onFinish = () => {
      void this.#finish(row, account, started.promise);
    };
    try {
      started.resolve(await this.#driveOnCandles(row, account, strategy));
    } catch (error) {
      started.reject(error);
      started.promise.catch(() => undefined);
      throw error;
    }
    const stop = await started.promise;

    this.#sessions.set(row.id, {
      accountId: account.id,
      kind: 'candles',
      persist: () => this.#persistStrategy(row.id, strategy),
      status: 'running',
      stop,
      strategyId: row.id,
    });
    logger.info(
      {pair: row.pair, strategyId: row.id, strategyName: row.strategyName, trigger: 'candles'},
      'Started strategy'
    );
  }

  /**
   * Removes a strategy that is done. It says so from inside its own turn, so it returns at once and
   * the rest runs after: the row goes only once its orders are confirmed cancelled, so a cancel that
   * did not land leaves it in place to be removed again.
   */
  async #finish(row: StrategyAttributes, account: AccountAttributes, started: Promise<ActiveSession['stop']>) {
    // Being removed, so a restart of its account meanwhile does not start it again.
    this.#removing.add(row.id);
    try {
      const stop = await started;
      await stop({cancelOpenOrders: true});
      const services = this.#accounts.get(account.id);
      await services?.runtime.stopped(String(row.id));
      await this.#forget(row.id, account.id);
      this.#sessions.delete(row.id);
      Strategy.destroy(row.id);
      await this.#closeAccountIfIdle(account.id);
      await this.#tell(row, finishMessage(row));
    } catch (error) {
      logger.error({err: error, strategyId: row.id}, 'Error auto-removing finished strategy');
    } finally {
      this.#removing.delete(row.id);
    }
  }

  /**
   * A strategy that decides about many instruments at once, run by its account's runtime. Its orders
   * are left in place when it stops: a floor under a holding protects it whoever is running.
   */
  #driveOnAccount(row: StrategyAttributes, account: AccountAttributes): Pick<ActiveSession, 'persist' | 'stop'> {
    const config: unknown = JSON.parse(row.config);
    const state: unknown = row.state === null ? undefined : JSON.parse(row.state);
    const strategy = createAccountStrategy(row.strategyName, {config, id: String(row.id), state});
    strategy.onMessage = text => {
      void this.#tell(row, strategyMessage(row, text));
    };
    const persist = () => Strategy.updateState(row.id, JSON.stringify(strategy.state));
    strategy.onSave = persist;
    const {runtime} = this.#servicesFor(account);
    const stop = runtime.add(strategy);
    // Stopped only once its decision under way is done, so nothing it routes outlives it.
    return {
      persist,
      stop: async () => {
        stop();
        await runtime.settled(String(row.id));
      },
    };
  }

  #servicesFor(account: AccountAttributes): AccountServices {
    const existing = this.#accounts.get(account.id);
    if (existing) {
      return existing;
    }
    const services = createAccountServices(account);
    const {runtime} = services;
    runtime.on('fill', (strategyId, fill) => {
      const row = Strategy.findByPk(Number(strategyId));
      if (row) {
        void this.#tell(row, fillMessage(row, fill));
      }
    });
    // A failure is reported and the strategy keeps running: the next decision may well succeed.
    const report = (strategyId: string, error: Error) => {
      logger.error({err: error, strategyId}, STRATEGY_ERROR_LOG_MESSAGE);
      const row = Strategy.findByPk(Number(strategyId));
      if (row) {
        void this.#tell(row, strategyMessage(row, `Failed: ${error.message}`));
      }
    };
    runtime.on('failure', report);
    // A refused order no retry will fix stops a candle strategy, which trades nothing else.
    runtime.on('refused', (strategyId, error) => {
      const row = Strategy.findByPk(Number(strategyId));
      if (row && this.#sessions.get(row.id)?.kind === 'candles') {
        void this.#handleSessionError(row, error);
      } else {
        report(strategyId, error);
      }
    });
    this.#accounts.set(account.id, services);
    return services;
  }

  async #closeAccount(accountId: number): Promise<void> {
    const services = this.#accounts.get(accountId);
    this.#accounts.delete(accountId);
    try {
      await services?.ledger.stop();
    } catch (error) {
      // Keep a failed teardown reachable for a retry, unless a newer runtime already took its place.
      if (services && !this.#accounts.has(accountId)) {
        this.#accounts.set(accountId, services);
      }
      throw error;
    }
  }

  /**
   * A strategy that trades one instrument, driven by that pair's candles on its account's runtime. Its
   * pair is its own while it runs, so it never trades against another strategy on the account.
   */
  async #driveOnCandles(
    row: StrategyAttributes,
    account: AccountAttributes,
    strategy: TradingStrategy
  ): Promise<ActiveSession['stop']> {
    strategy.onMessage = text => {
      void this.#tell(row, strategyMessage(row, text));
    };
    const {broker, runtime} = this.#servicesFor(account);
    // A pair named by the broker's own ticker (Trading212's `FB_US_EQ`) runs under the name its position is reported by.
    const pair = await broker.toSymbolPair(TradingPair.fromString(row.pair, ','));
    return runtime.addOnCandles(strategy, {id: String(row.id), pair});
  }

  /**
   * Stop and remove a strategy session.
   */
  async unsubscribeFromStrategy(strategyId: number): Promise<void> {
    this.#removing.add(strategyId);
    try {
      await this.#unsubscribe(strategyId);
    } finally {
      this.#removing.delete(strategyId);
    }
  }

  /**
   * Stops the account before deletion takes its journal with it. An inactive strategy may still
   * have orders to cancel, but one with no journal must not need working credentials to go away.
   */
  async stopForAccount(accountId: number): Promise<void> {
    await this.#restarting.get(accountId);
    await this.#waitForStarts(accountId);

    const journaled = await strategiesWithOrders(accountId);
    const running = [...this.#sessions.values()].filter(session => session.accountId === accountId);
    const ids = new Set([...journaled, ...running.map(session => session.strategyId)]);
    for (const id of ids) {
      await this.unsubscribeFromStrategy(id);
    }
    await this.#closeAccountIfIdle(accountId);
  }

  async #unsubscribe(strategyId: number): Promise<void> {
    // One still starting is stopped once it runs, so it cannot start trading after its row is gone.
    await this.#starting.get(strategyId)?.done;
    const active = this.#sessions.get(strategyId);
    if (!active) {
      await this.#clearInactive(strategyId);
      return;
    }
    // Throws while an order is still being cancelled, keeping the strategy so it can be removed again.
    await active.stop({cancelOpenOrders: true});
    this.#sessions.delete(strategyId);
    await this.#forget(strategyId, active.accountId);
    await this.#closeAccountIfIdle(active.accountId);
    logger.info({strategyId}, 'Stopped strategy');
  }

  /**
   * Takes the orders of a candle strategy that is not running off the book, e.g. one that failed to
   * start, before it is removed: its journal still names them, and nothing else would cancel them.
   */
  async #clearInactive(strategyId: number): Promise<void> {
    const row = Strategy.findByPk(strategyId);
    const account = row ? Account.findByPk(row.accountId) : undefined;
    if (!row || !account || isAccountStrategy(row.strategyName) || row.pair === ACCOUNT_WIDE) {
      return;
    }
    try {
      const {broker, runtime} = this.#servicesFor(account);
      // Under the name it ran by, where its orders were journaled.
      await runtime.clear(String(strategyId), await broker.toSymbolPair(TradingPair.fromString(row.pair, ',')));
    } finally {
      await this.#closeAccountIfIdle(account.id);
    }
  }

  /** Lets a removed strategy's instruments go, so a strategy added later can claim them. */
  async #forget(strategyId: number, accountId: number): Promise<void> {
    // An unreachable broker must not keep the strategy from being removed; its instruments stay owned then.
    try {
      await this.#accounts.get(accountId)?.runtime.remove(String(strategyId));
    } catch (error) {
      logger.error({err: error, strategyId}, 'Failed to release the instruments of a removed strategy');
    }
  }

  /** Lets go of the account's broker once no strategy runs on its runtime any more. */
  async #closeAccountIfIdle(accountId: number): Promise<void> {
    const inUse =
      [...this.#starting.values()].some(starting => starting.accountId === accountId) ||
      [...this.#sessions.values()].some(session => session.accountId === accountId);
    if (!inUse) {
      await this.#closeAccount(accountId);
    }
  }

  /**
   * Restart every active strategy session bound to an account. Used after the account's
   * credentials change so live sessions reconnect with the new keys. Each session persists
   * its strategy state, stops without cancelling open orders, then re-subscribes from the
   * freshly loaded row.
   */
  async restartForAccount(accountId: number): Promise<void> {
    if (this.#removingAccounts.has(accountId)) {
      return;
    }
    // Consecutive edits share a queue. Removal waits for the last one and sees a failed stop.
    const previous = this.#restarting.get(accountId) ?? Promise.resolve();
    const restart = previous.then(() => this.#restart(accountId));
    this.#restarting.set(accountId, restart);
    try {
      await restart;
    } finally {
      if (this.#restarting.get(accountId) === restart) {
        this.#restarting.delete(accountId);
      }
    }
  }

  async #waitForStarts(accountId: number): Promise<void> {
    await Promise.all(
      [...this.#starting.values()].filter(starting => starting.accountId === accountId).map(starting => starting.done)
    );
  }

  async #restart(accountId: number): Promise<void> {
    // Strategies still starting on the old keys are restarted too, rather than left on a runtime of their own.
    await this.#waitForStarts(accountId);
    const rows = Strategy.findByAccountIds([accountId]).filter(row => this.#sessions.has(row.id));
    for (const row of rows) {
      const active = this.#sessions.get(row.id);
      try {
        active?.persist();
      } catch (error) {
        logger.error({accountId, err: error, strategyId: row.id}, 'Failed to save strategy before account update');
      }
      // Keep the run and its account available for another attempt if it could not stop.
      await active?.stop({cancelOpenOrders: false});
      this.#sessions.delete(row.id);
    }
    // The strategies on its runtime share one connection to the broker, built from the old keys.
    await this.#closeAccount(accountId);
    for (const row of rows) {
      try {
        const freshRow = Strategy.findByPk(row.id);
        if (freshRow && !this.#removing.has(row.id)) {
          await this.#subscribe(freshRow);
        }
      } catch (error) {
        logger.error({accountId, err: error, strategyId: row.id}, 'Failed to restart strategy after account update');
      }
    }
  }

  /**
   * Stop a strategy after an unrecoverable session error: cancel any open orders so nothing
   * is left live on the exchange, drop it from the active sessions, and alert the user. The
   * persisted row is kept on purpose so the user can fix the cause and restart it. Guarded so
   * repeated `'error'` events only tear the session down once.
   */
  async #handleSessionError(row: StrategyAttributes, error: Error): Promise<void> {
    logger.error({err: error, strategyId: row.id, strategyName: row.strategyName}, STRATEGY_ERROR_LOG_MESSAGE);

    const active = this.#sessions.get(row.id);
    if (!active || this.#failing.has(row.id)) {
      return;
    }
    this.#failing.add(row.id);

    /*
     * Kept until its orders are confirmed cancelled: an error heard in its own turn stops it after the
     * turn, and a cancel that does not land leaves it to be removed again.
     */
    let message = errorMessage(row, error, 'stopped due to an error');
    try {
      await active.stop({cancelOpenOrders: true});
      await this.#accounts.get(active.accountId)?.runtime.stopped(String(row.id));
      this.#sessions.delete(row.id);
      await this.#closeAccountIfIdle(active.accountId);
    } catch (stopError) {
      logger.error({err: stopError, strategyId: row.id}, 'Error stopping strategy after failure');
      active.status = 'stuck';
      message = unconfirmedStop(row, error, stopError);
    } finally {
      this.#failing.delete(row.id);
    }

    await this.#tell(row, message);

    logger.info({strategyId: row.id, strategyName: row.strategyName}, 'Stopped strategy after error');
  }

  #persistStrategy(strategyId: number, strategy: TradingStrategy): void {
    if (strategy.state) {
      Strategy.updateState(strategyId, JSON.stringify(strategy.state));
    }
    if (strategy.config) {
      Strategy.updateConfig(strategyId, JSON.stringify(strategy.config));
    }
  }

  /** Sends one message, and only logs a failure to: what it reports is never held up by it. */
  async #tell(row: StrategyAttributes, message: string): Promise<void> {
    await this.#dispatcher.sendToAccount(row.accountId, message).catch((error: unknown) => {
      logger.error({err: error, strategyId: row.id}, 'Error sending a strategy message');
    });
  }
}
