import {TradingPair} from '@typedtrader/exchange';
import type {Fill} from '@typedtrader/exchange';
import {
  AccountLedger,
  AccountRuntime,
  createAccountStrategy,
  createStrategy,
  isAccountStrategy,
  OrderRouter,
  TradingSession,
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
  /** An account strategy runs on its account's runtime; a pair strategy on its own session. */
  kind: 'account' | 'pair';
  /** Writes the strategy's state and config to its row. */
  persist: () => void;
  strategyId: number;
  /** Tears the session down, whichever way the strategy is driven. */
  stop: (options: {cancelOpenOrders: boolean}) => Promise<void>;
}

/** Everything account strategies on one account share: one reader and one writer of the broker. */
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
  /** Pair strategies still starting, which already count as running on their account. */
  readonly #starting: Map<number, Pick<ActiveSession, 'accountId' | 'kind' | 'strategyId'>> = new Map();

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

    const kind = isAccountStrategy(row.strategyName) ? 'account' : 'pair';
    /*
     * A pair strategy trades past the account's ledger and cancels every order on its pair when it
     * stops, a floor an account strategy owns included. Until pair strategies route through the same
     * ledger, the two kinds do not share an account.
     */
    const other = [...this.#sessions.values(), ...this.#starting.values()].find(
      session => session.accountId === account.id && session.kind !== kind
    );
    if (other) {
      throw new Error(
        `Strategy "${other.strategyId}" on this account is a ${other.kind} strategy, and the two kinds cannot share an account yet.`
      );
    }

    if (kind === 'account') {
      this.#sessions.set(row.id, {
        ...this.#driveOnAccount(row, account),
        accountId: account.id,
        kind,
        strategyId: row.id,
      });
      logger.info({strategyId: row.id, strategyName: row.strategyName, trigger: 'account'}, 'Started strategy');
      return;
    }

    // Reserved before the first wait, so an account strategy starting meanwhile sees it.
    this.#starting.set(row.id, {accountId: account.id, kind, strategyId: row.id});
    try {
      await this.#subscribePair(row, account);
    } finally {
      this.#starting.delete(row.id);
    }
  }

  async #subscribePair(row: StrategyAttributes, account: AccountAttributes): Promise<void> {
    const config: unknown = JSON.parse(row.config);

    const strategy = createStrategy(row.strategyName, config);

    // Restore persisted state if available
    if (row.state) {
      const persisted = persistedStateSchema.parse(JSON.parse(row.state));
      strategy.restoreState(persisted);
    }

    const exchange = getAccountBrokerClient(account);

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
    const stop =
      trigger.kind === 'interval'
        ? this.#driveOnInterval(row, account, strategy, exchange, trigger.intervalMs)
        : await this.#driveOnCandles(row, strategy, exchange);

    /*
     * Auto-remove when the strategy signals it is terminally done (e.g. the kill-switch
     * sell has fully filled). Cancel any still-open orders on the way out so we don't
     * leave stray limit orders (e.g. a retried kill-switch order) behind on the exchange.
     */
    strategy.onFinish = async () => {
      try {
        await stop({cancelOpenOrders: true});
        this.#sessions.delete(row.id);
        Strategy.destroy(row.id);
        await this.#sendFinishNotification(row);
      } catch (error) {
        logger.error({err: error, strategyId: row.id}, 'Error auto-removing finished strategy');
      }
    };

    this.#sessions.set(row.id, {
      accountId: account.id,
      kind: 'pair',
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
    const runtime = new AccountRuntime({ledger, market: broker, router});
    // A failure is reported and the strategy keeps running: the next decision may well succeed.
    runtime.on('failure', (strategyId, error) => {
      logger.error({err: error, strategyId}, STRATEGY_ERROR_LOG_MESSAGE);
      const row = Strategy.findByPk(Number(strategyId));
      if (row) {
        void this.#sendStrategyMessage(row, `Failed: ${error.message}`).catch((notifyError: unknown) => {
          logger.error({err: notifyError, strategyId}, 'Error notifying user of strategy failure');
        });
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

  /** A strategy that trades one instrument, driven by that pair's candle stream. */
  async #driveOnCandles(
    row: StrategyAttributes,
    strategy: TradingStrategy,
    exchange: ReturnType<typeof getAccountBrokerClient>
  ): Promise<ActiveSession['stop']> {
    const session = new TradingSession({
      broker: exchange,
      pair: TradingPair.fromString(row.pair, ','),
      strategy,
    });

    session.on('fill', async (fill: Fill) => {
      try {
        await this.#sendFillNotification(row, fill);
      } catch (error) {
        logger.error({err: error, strategyId: row.id}, 'Error handling fill');
      }
    });

    session.on('message', async (text: string) => {
      try {
        await this.#sendStrategyMessage(row, text);
      } catch (error) {
        logger.error({err: error, strategyId: row.id}, 'Error handling strategy message');
      }
    });

    session.on('error', (error: Error) => {
      void this.#handleSessionError(row, error);
    });

    await session.start();
    return options => session.stop(options);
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
    exchange: ReturnType<typeof getAccountBrokerClient>,
    intervalMs: number
  ): ActiveSession['stop'] {
    const context: TriggerContext = {api: getAccountAlpacaAPI(account), broker: exchange, now: Date.now};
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
    if (active) {
      await active.stop({cancelOpenOrders: true});
      this.#sessions.delete(strategyId);
      if (active.kind === 'account') {
        // An unreachable broker must not keep the strategy from being removed; its instruments stay owned then.
        try {
          await this.#accounts.get(active.accountId)?.runtime.remove(String(strategyId));
        } catch (error) {
          logger.error({err: error, strategyId}, 'Failed to release the instruments of a removed strategy');
        }
        await this.#closeAccountIfIdle(active.accountId);
      }
      logger.info({strategyId}, 'Stopped strategy');
    }
  }

  /** Lets go of the account's broker once no account strategy runs on it any more. */
  async #closeAccountIfIdle(accountId: number): Promise<void> {
    const inUse = [...this.#sessions.values()].some(
      session => session.accountId === accountId && session.kind === 'account'
    );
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
    // Account strategies share one connection to the broker, built from the old keys.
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
    if (!active) {
      return;
    }
    this.#sessions.delete(row.id);

    try {
      await active.stop({cancelOpenOrders: true});
    } catch (stopError) {
      logger.error({err: stopError, strategyId: row.id}, 'Error stopping strategy after failure');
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
