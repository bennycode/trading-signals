import {IbkrBroker, OrderSide, OrderType, type Broker, type Fill} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {logger} from '../logger.js';
import type {Notifier, StopNews, TradeEvent} from './Notifier.js';
import {fetchStopNews, unavailableStopNews} from './stopNews.js';

/** What the reporter needs of a broker: its fills, and the errors of watching them. */
type FillBroker = Pick<Broker, 'unwatchOrders' | 'watchOrders'> & {
  off(event: string, listener: Parameters<Broker['off']>[1]): unknown;
  on(event: string, listener: Parameters<Broker['on']>[1]): unknown;
};

type NewsLookup = (account: AccountAttributes, fill: Fill, accounts: readonly AccountAttributes[]) => Promise<StopNews>;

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
  readonly #starting = new Map<number, {credentials: string}>();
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
    this.#starting.clear();
    for (const accountId of this.#watching.keys()) {
      this.stopForAccount(accountId);
    }
  }

  /** Release this account immediately, including a subscription still waiting for its topic. */
  stopForAccount(accountId: number): void {
    this.#starting.delete(accountId);
    this.#watching.get(accountId)?.stop();
    this.#watching.delete(accountId);
  }

  /** Switch to the validated keys without waiting for the next periodic sync. */
  async restartForAccount(account: AccountAttributes): Promise<void> {
    this.stopForAccount(account.id);
    if (!this.#stopped && account.exchange !== IbkrBroker.NAME) {
      await this.#start(account);
    }
  }

  /** Follows every account there is now, and lets go of one removed or given new keys. */
  async sync(): Promise<void> {
    if (this.#stopped) {
      return;
    }
    const accounts = this.#accounts();
    for (const [accountId, watching] of this.#watching) {
      if (!accounts.some(account => account.id === accountId && credentialsOf(account) === watching.credentials)) {
        this.stopForAccount(accountId);
      }
    }
    // Each started on its own, so an account whose broker does not answer holds up no other.
    await Promise.all(
      accounts
        .filter(account => account.exchange !== IbkrBroker.NAME && !this.#watching.has(account.id))
        // A start still under way for the same keys is waited for, not started again; one for old keys is not.
        .filter(account => this.#starting.get(account.id)?.credentials !== credentialsOf(account))
        .map(account => this.#start(account))
    );
  }

  async #start(account: AccountAttributes): Promise<void> {
    const {id} = account;
    const pending = {credentials: credentialsOf(account)};
    this.#starting.set(id, pending);
    try {
      const broker = this.#brokerOf(account);
      const topic = await broker.watchOrders();
      // Only the latest start may keep a subscription, and only while its account still exists.
      try {
        const current = this.#starting.get(id) === pending && this.#accounts().find(each => each.id === id);
        if (current && credentialsOf(current) === pending.credentials) {
          this.#watching.set(id, {...pending, stop: this.#listen(account, broker, topic)});
        }
      } finally {
        if (this.#starting.get(id) !== pending || !this.#watching.has(id)) {
          broker.unwatchOrders(topic);
        }
      }
    } catch (error) {
      logger.warn({accountId: id, err: error}, 'Stop fills of the account are not reported');
    } finally {
      if (this.#starting.get(id) === pending) {
        this.#starting.delete(id);
      }
    }
  }

  #listen(account: AccountAttributes, broker: FillBroker, topic: string): () => void {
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
      broker.unwatchOrders(topic);
      broker.off(topic, heard);
      broker.off('error', failed);
    };
  }

  async #report(watched: AccountAttributes, fill: Fill): Promise<void> {
    // Read again: an account removed since the last sync no longer belongs to anyone who should hear of it.
    const accounts = this.#accounts();
    const account = accounts.find(({id}) => id === watched.id);
    if (!account) {
      return;
    }
    const news = await this.#newsOf(account, fill, accounts).catch((error: unknown) =>
      unavailableStopNews(account.id, fill.pair.base, error)
    );
    const event: TradeEvent = {
      accountId: account.id,
      accountName: account.name,
      fill,
      kind: 'stopFilled',
      news,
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
