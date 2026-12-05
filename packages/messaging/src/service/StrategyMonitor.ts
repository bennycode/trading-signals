import {TradingPair} from '@typedtrader/exchange';
import type {Fill} from '@typedtrader/exchange';
import {
  AccountLedger,
  AccountRuntime,
  createAccountStrategy,
  createStrategy,
  isAccountStrategy,
  OrderRouter,
} from 'trading-strategies';
import type {Strategy as TradingStrategy, TriggerContext} from 'trading-strategies';
import {z} from 'zod';
import {getAccountAlpacaAPI, getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {db} from '../database/initializeDatabase.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {SqliteOrderJournal, SqliteOwnershipStore} from '../database/models/AccountLedgerStores.js';
import {Strategy, type StrategyAttributes} from '../database/models/Strategy.js';
import {logger} from '../logger.js';
import type {PlatformDispatcher} from './PlatformDispatcher.js';

interface ActiveSession {
  accountId: number;
  /**
   * Account and candle strategies run on their account's runtime, so they share one reader and one
   * writer of the broker; an interval strategy runs on its own clock.
   */
  kind: 'account' | 'candles' | 'interval';
  /** Writes the strategy's state and config to its row. */
  persist: () => void;
  strategyId: number;
  /** Tears the session down, whichever way the strategy is driven. */
  stop: (options: {cancelOpenOrders: boolean}) => Promise<void>;
}

/** Everything the strategies on one account share: one reader and one writer of the broker. */
interface AccountServices {
  ledger: AccountLedger;
  runtime: AccountRuntime;
}

const persistedStateSchema = z.record(z.string(), z.unknown());

/** Pino log message used when a session surfaces an unrecoverable error. Exported for tests. */
export const STRATEGY_ERROR_LOG_MESSAGE = 'Strategy error';

/** Format a strategy-emitted text into the user-facing message string. Exported for tests. */
export function formatStrategyMessage(strategyName: string, pair: string, text: string) {
  return `${strategyName} (${pair}): ${text}`;
}

export class StrategyMonitor {
  readonly #dispatcher: PlatformDispatcher;
  readonly #sessions: Map<number, ActiveSession> = new Map();
  readonly #accounts: Map<number, AccountServices> = new Map();
  /** Strategies being stopped after an error, so an error that repeats stops them only once. */
  readonly #failing: Set<number> = new Set();
  /** Strategies still starting, by id, with their account: its runtime is in use while they start. */
  readonly #starting: Map<number, number> = new Map();

  constructor(dispatcher: PlatformDispatcher) {
    this.#dispatcher = dispatcher;
  }

  /**
   * Start all persisted strategies. Call once on application startup.
   */
  async start(): Promise<void> {
    const rows = Strategy.findAllOrderedById();
    for (const row of rows) {
      try {
        await this.subscribeToStrategy(row);
        await this.#dispatcher.sendToAccount(row.accountId, `Strategy "${row.id}" started.`);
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

  /**
   * Start a new TradingSession for a persisted strategy row.
   */
  async subscribeToStrategy(row: StrategyAttributes): Promise<void> {
    if (this.#sessions.has(row.id)) {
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
        strategyId: row.id,
      });
      logger.info({strategyId: row.id, strategyName: row.strategyName, trigger: 'account'}, 'Started strategy');
      return;
    }

    this.#starting.set(row.id, account.id);
    try {
      await this.#subscribePair(row, account);
    } catch (error) {
      this.#starting.delete(row.id);
      await this.#closeAccountIfIdle(account.id);
      throw error;
    }
    this.#starting.delete(row.id);
  }

  async #subscribePair(row: StrategyAttributes, account: AccountAttributes): Promise<void> {
    const config: unknown = JSON.parse(row.config);

    const strategy = createStrategy(row.strategyName, config);

    // Restore persisted state if available
    if (row.state) {
      const persisted = persistedStateSchema.parse(JSON.parse(row.state));
      strategy.restoreState(persisted);
    }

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

    const trigger = strategy.trigger;
    /*
     * Removed once it says it is done (e.g. the kill-switch sell has fully filled), with its orders
     * cancelled. Wired before it starts, since a fill heard while it warms up may be its last.
     */
    const started = Promise.withResolvers<ActiveSession['stop']>();
    strategy.onFinish = () => {
      void this.#finish(row, account, started.promise);
    };
    try {
      started.resolve(
        trigger.kind === 'interval'
          ? this.#driveOnInterval(row, account, strategy, trigger.intervalMs)
          : await this.#driveOnCandles(row, account, strategy)
      );
    } catch (error) {
      started.reject(error);
      started.promise.catch(() => undefined);
      throw error;
    }
    const stop = await started.promise;

    this.#sessions.set(row.id, {
      accountId: account.id,
      kind: trigger.kind === 'interval' ? 'interval' : 'candles',
      persist: () => this.#persistStrategy(row.id, strategy),
      stop,
      strategyId: row.id,
    });
    logger.info(
      {pair: row.pair, strategyId: row.id, strategyName: row.strategyName, trigger: trigger.kind},
      'Started strategy'
    );
  }

  /**
   * Removes a strategy that is done. It says so from inside its own turn, so it returns at once and
   * the rest runs after: the row goes only once its orders are confirmed cancelled, so a cancel that
   * did not land leaves it in place to be removed again.
   */
  async #finish(row: StrategyAttributes, account: AccountAttributes, started: Promise<ActiveSession['stop']>) {
    try {
      const stop = await started;
      await stop({cancelOpenOrders: true});
      const services = this.#accounts.get(account.id);
      await services?.runtime.stopped(String(row.id));
      await this.#forget(row.id, account.id);
      this.#sessions.delete(row.id);
      Strategy.destroy(row.id);
      await this.#closeAccountIfIdle(account.id);
      await this.#sendFinishNotification(row);
    } catch (error) {
      logger.error({err: error, strategyId: row.id}, 'Error auto-removing finished strategy');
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
      void this.#sendStrategyMessage(row, text).catch((error: unknown) => {
        logger.error({err: error, strategyId: row.id}, 'Error handling strategy message');
      });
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
    const broker = getAccountBrokerClient(account);
    const ledger = new AccountLedger({broker, store: new SqliteOwnershipStore(db, account.id)});
    const router = new OrderRouter({broker, journal: new SqliteOrderJournal(db, account.id), ledger});
    const runtime = new AccountRuntime({candles: broker, ledger, market: broker, router});
    runtime.on('fill', (strategyId, fill) => {
      const row = Strategy.findByPk(Number(strategyId));
      if (row) {
        void this.#sendFillNotification(row, fill).catch((error: unknown) => {
          logger.error({err: error, strategyId}, 'Error handling fill');
        });
      }
    });
    // A failure is reported and the strategy keeps running: the next decision may well succeed.
    const report = (strategyId: string, error: Error) => {
      logger.error({err: error, strategyId}, STRATEGY_ERROR_LOG_MESSAGE);
      const row = Strategy.findByPk(Number(strategyId));
      if (row) {
        void this.#sendStrategyMessage(row, `Failed: ${error.message}`).catch((notifyError: unknown) => {
          logger.error({err: notifyError, strategyId}, 'Error notifying user of strategy failure');
        });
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
    const services = {ledger, runtime};
    this.#accounts.set(account.id, services);
    return services;
  }

  async #closeAccount(accountId: number): Promise<void> {
    const services = this.#accounts.get(accountId);
    this.#accounts.delete(accountId);
    await services?.ledger.stop();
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
      void this.#sendStrategyMessage(row, text).catch((error: unknown) => {
        logger.error({err: error, strategyId: row.id}, 'Error handling strategy message');
      });
    };
    const {runtime} = this.#servicesFor(account);
    return runtime.addOnCandles(strategy, {id: String(row.id), pair: TradingPair.fromString(row.pair, ',')});
  }

  /**
   * A strategy that decides on a clock rather than on one instrument's prices. Ticks run one after
   * another, never concurrently: a tick that overlapped the previous one would read positions the
   * previous one has already decided to change and place the same orders twice.
   *
   * Nothing is cancelled on the way out, because an interval strategy owns no pair whose book could
   * be cleared; what keeps it from repeating work across a restart is its own persisted state.
   */
  #driveOnInterval(
    row: StrategyAttributes,
    account: AccountAttributes,
    strategy: TradingStrategy,
    intervalMs: number
  ): ActiveSession['stop'] {
    const context: TriggerContext = {
      api: getAccountAlpacaAPI(account),
      broker: getAccountBrokerClient(account),
      now: Date.now,
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    strategy.onMessage = text => {
      void this.#sendStrategyMessage(row, text).catch((error: unknown) => {
        logger.error({err: error, strategyId: row.id}, 'Error handling strategy message');
      });
    };

    const tick = async (): Promise<void> => {
      try {
        await strategy.onTrigger(context);
      } catch (error) {
        await this.#handleSessionError(row, error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (!stopped) {
        timer = setTimeout(() => void tick(), intervalMs);
      }
    };

    /*
     * First tick right away, so a freshly added portfolio reports what it would do instead of
     * leaving the user to wait out an interval to find out. Repeating work is prevented by the
     * strategy's own state, not by the delay.
     */
    timer = setTimeout(() => void tick(), 0);

    return async () => {
      stopped = true;
      clearTimeout(timer);
      strategy.onMessage = undefined;
    };
  }

  /**
   * Stop and remove a strategy session.
   */
  async unsubscribeFromStrategy(strategyId: number): Promise<void> {
    const active = this.#sessions.get(strategyId);
    if (!active) {
      await this.#clearInactive(strategyId);
      return;
    }
    // Throws while an order is still being cancelled, keeping the strategy so it can be removed again.
    await active.stop({cancelOpenOrders: true});
    this.#sessions.delete(strategyId);
    if (active.kind !== 'interval') {
      await this.#forget(strategyId, active.accountId);
    }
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
    if (!row || !account || isAccountStrategy(row.strategyName) || row.pair === '*') {
      return;
    }
    try {
      await this.#servicesFor(account).runtime.clear(String(strategyId), TradingPair.fromString(row.pair, ','));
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
      [...this.#starting.values()].includes(accountId) ||
      [...this.#sessions.values()].some(session => session.accountId === accountId && session.kind !== 'interval');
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
    const rows = Strategy.findByAccountIds([accountId]).filter(row => this.#sessions.has(row.id));
    for (const row of rows) {
      const active = this.#sessions.get(row.id);
      try {
        active?.persist();
      } catch (error) {
        logger.error({accountId, err: error, strategyId: row.id}, 'Failed to save strategy before account update');
      }
      try {
        await active?.stop({cancelOpenOrders: false});
      } catch (error) {
        logger.error({accountId, err: error, strategyId: row.id}, 'Failed to stop strategy after account update');
      }
      this.#sessions.delete(row.id);
    }
    // The strategies on its runtime share one connection to the broker, built from the old keys.
    await this.#closeAccount(accountId);
    for (const row of rows) {
      try {
        const freshRow = Strategy.findByPk(row.id);
        if (freshRow) {
          await this.subscribeToStrategy(freshRow);
        }
        logger.info({accountId, strategyId: row.id}, 'Restarted strategy after account update');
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
    try {
      await active.stop({cancelOpenOrders: true});
      await this.#accounts.get(active.accountId)?.runtime.stopped(String(row.id));
      this.#sessions.delete(row.id);
      await this.#closeAccountIfIdle(active.accountId);
    } catch (stopError) {
      logger.error({err: stopError, strategyId: row.id}, 'Error stopping strategy after failure');
    } finally {
      this.#failing.delete(row.id);
    }

    try {
      await this.#sendErrorNotification(row, error);
    } catch (notifyError) {
      logger.error({err: notifyError, strategyId: row.id}, 'Error notifying user of strategy failure');
    }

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

  async #sendFillNotification(row: StrategyAttributes, fill: Fill): Promise<void> {
    const message = `Order Filled!\n\nStrategy: ${row.strategyName}\nPair: ${row.pair}\nSide: ${fill.side}\nPrice: ${fill.price}\nSize: ${fill.size}\nFee: ${fill.fee} ${fill.feeAsset}\nOrder ID: ${fill.order_id}`;
    await this.#dispatcher.sendToAccount(row.accountId, message);
  }

  async #sendStrategyMessage(row: StrategyAttributes, text: string): Promise<void> {
    const message = formatStrategyMessage(row.strategyName, row.pair, text);
    await this.#dispatcher.sendToAccount(row.accountId, message);
  }

  async #sendFinishNotification(row: StrategyAttributes): Promise<void> {
    const message = `Strategy finished and removed.\n\nID: ${row.id}\nStrategy: ${row.strategyName}\nPair: ${row.pair}`;
    await this.#dispatcher.sendToAccount(row.accountId, message);
  }

  async #sendErrorNotification(row: StrategyAttributes, error: Error): Promise<void> {
    const message = `Strategy stopped due to an error.\n\nID: ${row.id}\nStrategy: ${row.strategyName}\nPair: ${row.pair}\nError: ${error.message}\n\nFix the cause and restart it when ready.`;
    await this.#dispatcher.sendToAccount(row.accountId, message);
  }
}
