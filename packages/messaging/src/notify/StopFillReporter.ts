import {IbkrBroker, OrderSide, OrderType, type Broker, type Fill} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {logger} from '../logger.js';
import type {Notifier, StopNews, TradeEvent} from './Notifier.js';
import {fetchStopNews} from './stopNews.js';

/** What the reporter needs of a broker: its fills, and the errors of watching them. */
type FillBroker = Pick<Broker, 'unwatchOrders' | 'watchOrders'> & {
  off(event: string, listener: Parameters<Broker['off']>[1]): unknown;
  on(event: string, listener: Parameters<Broker['on']>[1]): unknown;
};

type NewsLookup = (
  account: AccountAttributes,
  fill: Fill,
  accounts: readonly AccountAttributes[]
) => Promise<StopNews | undefined>;

/** How often the accounts are read again, so one added, removed or given new keys is followed. */
const SYNC_INTERVAL_MS = 5 * 60_000;

/** An edit may change the key, the secret or both, and either means watching under the new ones. */
const credentialsOf = (account: AccountAttributes) => `${account.apiKey}:${account.apiSecret}`;

const isStopSale = (fill: Fill) =>
  fill.side === OrderSide.SELL && (fill.orderType === OrderType.STOP || fill.orderType === OrderType.STOP_LIMIT);

/**
 * Watches the fills of every account, whoever placed the order, a strategy or its owner by hand, and
 * hands each protective stop that sold to the notifiers. IBKR is not watched: its fills do not say which
 * order type filled, and watching it would start its gateway for nothing.
 */
export class StopFillReporter {
  readonly #notifiers: readonly Notifier[];
  readonly #brokerOf: (account: AccountAttributes) => FillBroker;
  readonly #accounts: () => readonly AccountAttributes[];
  readonly #newsOf: NewsLookup;
  readonly #watching = new Map<number, {credentials: string; stop: () => void}>();
  /** The keys each account is being started with, while it is. */
  readonly #starting = new Map<number, string>();
  #stopped = false;
  #timer: NodeJS.Timeout | undefined;

  constructor(
    notifiers: readonly Notifier[],
    options: {
      accounts?: () => readonly AccountAttributes[];
      brokerOf?: (account: AccountAttributes) => FillBroker;
      newsOf?: NewsLookup;
    } = {}
  ) {
    this.#notifiers = notifiers;
    this.#accounts = options.accounts ?? (() => Account.findAllOrderedById());
    this.#brokerOf = options.brokerOf ?? getAccountBrokerClient;
    this.#newsOf = options.newsOf ?? ((account, fill, accounts) => fetchStopNews({account, accounts, fill}));
  }

  async start(): Promise<void> {
    // Set first, so a broker that does not answer at start-up still lets accounts be followed later.
    this.#timer = setInterval(() => void this.sync(), SYNC_INTERVAL_MS);
    this.#timer.unref();
    await this.sync();
  }

  stop(): void {
    this.#stopped = true;
    clearInterval(this.#timer);
    for (const watching of this.#watching.values()) {
      watching.stop();
    }
    this.#watching.clear();
  }

  /** Follows every account there is now, and lets go of one removed or given new keys. */
  async sync(): Promise<void> {
    const accounts = this.#accounts();
    for (const [accountId, watching] of this.#watching) {
      if (!accounts.some(account => account.id === accountId && credentialsOf(account) === watching.credentials)) {
        watching.stop();
        this.#watching.delete(accountId);
      }
    }
    // Each started on its own, so an account whose broker does not answer holds up no other.
    await Promise.all(
      accounts
        .filter(account => account.exchange !== IbkrBroker.NAME && !this.#watching.has(account.id))
        // A start still under way for the same keys is waited for, not started again; one for old keys is not.
        .filter(account => this.#starting.get(account.id) !== credentialsOf(account))
        .map(async account => {
          const credentials = credentialsOf(account);
          this.#starting.set(account.id, credentials);
          try {
            const stop = await this.#watch(account);
            // The account may have been removed, given new keys, or the reporter stopped, while it started.
            const current = this.#starting.get(account.id) === credentials && !this.#stopped;
            if (
              current &&
              credentialsOf(this.#accounts().find(each => each.id === account.id) ?? account) === credentials
            ) {
              this.#watching.set(account.id, {credentials, stop});
            } else {
              stop();
            }
          } catch (error) {
            logger.warn({accountId: account.id, err: error}, 'Stop fills of the account are not reported');
          } finally {
            if (this.#starting.get(account.id) === credentials) {
              this.#starting.delete(account.id);
            }
          }
        })
    );
  }

  /** Starts watching the account's fills, and returns the call that stops it. */
  async #watch(account: AccountAttributes): Promise<() => void> {
    const broker = this.#brokerOf(account);
    const topic = await broker.watchOrders();
    const heard = (fill: Fill) => {
      if (isStopSale(fill)) {
        this.#report(account, fill).catch((error: unknown) =>
          logger.error({accountId: account.id, err: error}, 'Reporting a stop fill failed')
        );
      }
    };
    // A poll that failed is retried by the broker; heard here, it does not end the process.
    const failed = (error: unknown) => logger.warn({accountId: account.id, err: error}, 'Watching fills failed');
    broker.on(topic, heard);
    broker.on('error', failed);
    return () => {
      broker.off('error', failed);
      broker.unwatchOrders(topic);
    };
  }

  async #report(watched: AccountAttributes, fill: Fill): Promise<void> {
    // Read again: an account removed since the last sync no longer belongs to anyone who should hear of it.
    const accounts = this.#accounts();
    const account = accounts.find(({id}) => id === watched.id);
    if (!account) {
      return;
    }
    const news = await this.#newsOf(account, fill, accounts).catch((error: unknown) => {
      logger.warn({accountId: account.id, err: error, symbol: fill.pair.base}, 'Fetching news for stop fill failed');
      return {kind: 'unavailable'} as const;
    });
    const event: TradeEvent = {
      accountId: account.id,
      accountName: account.name,
      fill,
      kind: 'stopFilled',
      ...(news ? {news} : {}),
      userId: account.userId,
    };
    // One channel that fails does not keep the others from telling.
    await Promise.all(
      this.#notifiers.map(notifier =>
        notifier
          .notify(event)
          .catch((error: unknown) => logger.error({accountId: account.id, err: error}, 'Notify failed'))
      )
    );
  }
}
