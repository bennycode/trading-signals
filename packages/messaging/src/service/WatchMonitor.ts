import type {Broker, Candle, CandleFeed} from '@typedtrader/exchange';
import {TradingPair} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {Account} from '../database/models/Account.js';
import type {WatchAttributes} from '../database/models/Watch.js';
import {Watch} from '../database/models/Watch.js';
import {logger} from '../logger.js';
import type {PlatformDispatcher} from './PlatformDispatcher.js';

interface Subscription {
  accountId: number;
  broker: Broker & CandleFeed;
  topicId?: string;
}

export class WatchMonitor {
  readonly #dispatcher: PlatformDispatcher;
  readonly #removingAccounts: ReadonlySet<number>;
  readonly #subscriptions = new Map<number, Subscription>();

  constructor(dispatcher: PlatformDispatcher, removingAccounts: ReadonlySet<number> = new Set()) {
    this.#dispatcher = dispatcher;
    this.#removingAccounts = removingAccounts;
  }

  /**
   * Start monitoring all existing watches via WebSocket subscriptions.
   * Call this once when the application starts.
   */
  async start(): Promise<void> {
    const watches = Watch.findAllOrderedById();
    for (const watch of watches) {
      /*
       * Isolate failures: a single misconfigured watch (e.g. a Trading212 account with a
       * missing/invalid market-data source, or a transient auth/network error) must not
       * abort startup for the remaining watches.
       */
      try {
        await this.subscribeToWatch(watch);
        if (this.#subscriptions.get(watch.id)?.topicId !== undefined && !this.#removingAccounts.has(watch.accountId)) {
          await this.#dispatcher.sendToAccount(watch.accountId, `Watch "${watch.id}" started.`);
        }
      } catch (error) {
        logger.error({accountId: watch.accountId, err: error, watchId: watch.id}, 'Failed to start watch');
      }
    }
  }

  /**
   * Stop all active subscriptions.
   */
  stop(): void {
    for (const watchId of this.#subscriptions.keys()) {
      this.unsubscribeFromWatch(watchId);
    }
  }

  /** Stop this account's watches, including any still waiting for the broker to open a stream. */
  stopForAccount(accountId: number): void {
    for (const [watchId, subscription] of this.#subscriptions) {
      if (subscription.accountId === accountId) {
        this.unsubscribeFromWatch(watchId);
      }
    }
  }

  /**
   * Subscribe to a new watch. Call this when a watch is created.
   */
  async subscribeToWatch(watch: WatchAttributes): Promise<void> {
    if (this.#removingAccounts.has(watch.accountId) || this.#subscriptions.has(watch.id)) {
      return;
    }

    const account = Account.findByPk(watch.accountId);
    if (!account) {
      logger.warn({accountId: watch.accountId, watchId: watch.id}, 'Account not found for watch');
      return;
    }

    const pair = TradingPair.fromString(watch.pair, ',');

    const exchange = getAccountBrokerClient(account);

    // Subscribe to candle updates and get the topicId
    const createdAtDate = watch.createdAt ? new Date(watch.createdAt) : null;
    const openTimeInISO =
      createdAtDate && !isNaN(createdAtDate.getTime()) ? createdAtDate.toISOString() : new Date().toISOString();

    // A feed can retry forever. Remember the watch now so removal can release a topic that arrives late.
    const subscription: Subscription = {accountId: watch.accountId, broker: exchange};
    this.#subscriptions.set(watch.id, subscription);
    let topicId: string;
    try {
      topicId = await exchange.watchCandles(pair, watch.intervalMs, openTimeInISO);
    } catch (error) {
      if (this.#subscriptions.get(watch.id) === subscription) {
        this.#subscriptions.delete(watch.id);
      }
      throw error;
    }
    if (this.#subscriptions.get(watch.id) !== subscription) {
      exchange.unwatchCandles(topicId);
      return;
    }
    subscription.topicId = topicId;

    // Set up listener for candle events
    exchange.on(topicId, async (candle: Candle) => {
      try {
        const currentPrice = parseFloat(candle.close);
        const alertPrice = parseFloat(watch.alertPrice);

        const triggered = watch.thresholdDirection === 'up' ? currentPrice >= alertPrice : currentPrice <= alertPrice;

        if (triggered && !this.#removingAccounts.has(watch.accountId)) {
          await this.#sendAlert(watch, currentPrice);
          if (this.#subscriptions.get(watch.id) === subscription) {
            this.unsubscribeFromWatch(watch.id);
            Watch.destroy(watch.id);
          }
        }
      } catch (error) {
        logger.error({err: error, watchId: watch.id}, 'Error processing candle');
      }
    });

    logger.info({pair: watch.pair, watchId: watch.id}, 'Subscribed to watch');
  }

  /**
   * Unsubscribe from a watch. Call this when a watch is manually removed.
   */
  unsubscribeFromWatch(watchId: number): void {
    const subscription = this.#subscriptions.get(watchId);
    if (subscription) {
      if (subscription.topicId !== undefined) {
        subscription.broker.unwatchCandles(subscription.topicId);
        subscription.broker.removeAllListeners(subscription.topicId);
      }
      this.#subscriptions.delete(watchId);
      logger.info({watchId}, 'Unsubscribed from watch');
    }
  }

  /**
   * Restart every active watch subscription bound to an account. Used after the account's
   * credentials change so subscriptions reconnect with the new keys. Watches hold no
   * accumulated state, so the existing subscription is simply torn down and recreated from
   * the freshly loaded row.
   */
  async restartForAccount(accountId: number): Promise<void> {
    if (this.#removingAccounts.has(accountId)) {
      return;
    }
    const watches = Watch.findByAccountIds([accountId]);
    for (const watch of watches) {
      if (this.#removingAccounts.has(accountId) || !this.#subscriptions.has(watch.id)) {
        continue;
      }
      try {
        this.unsubscribeFromWatch(watch.id);
        const freshWatch = Watch.findByPk(watch.id);
        if (freshWatch) {
          await this.subscribeToWatch(freshWatch);
        }
        logger.info({accountId, watchId: watch.id}, 'Restarted watch after account update');
      } catch (error) {
        logger.error({accountId, err: error, watchId: watch.id}, 'Failed to restart watch after account update');
      }
    }
  }

  async #sendAlert(watch: WatchAttributes, currentPrice: number): Promise<void> {
    const {counter} = TradingPair.fromString(watch.pair, ',');

    const dirSymbol = watch.thresholdDirection === 'up' ? '+' : '-';
    const thresholdDisplay =
      watch.thresholdType === 'percent'
        ? `${dirSymbol}${watch.thresholdValue}%`
        : `${dirSymbol}${watch.thresholdValue} ${counter}`;

    const baselinePrice = parseFloat(watch.baselinePrice);
    const diff = currentPrice - baselinePrice;
    const diffPercent = ((diff / baselinePrice) * 100).toFixed(2);
    const diffDisplay = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)} ${counter} (${diff >= 0 ? '+' : ''}${diffPercent}%)`;

    const message = `Price Alert Triggered!\n\nPair: ${watch.pair}\nBaseline: ${watch.baselinePrice} ${counter}\nAlert price: ${watch.alertPrice} ${counter}\nCurrent: ${currentPrice} ${counter}\nDiff: ${diffDisplay}\nThreshold: ${thresholdDisplay}\n\nThis watch has been automatically removed.`;

    await this.#dispatcher.sendToAccount(watch.accountId, message);
  }
}
