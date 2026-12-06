import {IbkrBroker, OrderSide, OrderType, type Broker, type Fill} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {logger} from '../logger.js';
import type {Notifier} from './Notifier.js';

/** What the reporter needs of a broker: its fills, and the errors of watching them. */
type FillBroker = Pick<Broker, 'unwatchOrders' | 'watchOrders'> & {
  off(event: string, listener: Parameters<Broker['off']>[1]): unknown;
  on(event: string, listener: Parameters<Broker['on']>[1]): unknown;
};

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
  readonly #watching = new Map<number, {credentials: string; stop: () => void}>();
  readonly #starting = new Set<number>();
  #timer: NodeJS.Timeout | undefined;

  constructor(
    notifiers: readonly Notifier[],
    options: {
      accounts?: () => readonly AccountAttributes[];
      brokerOf?: (account: AccountAttributes) => FillBroker;
    } = {}
  ) {
    this.#notifiers = notifiers;
    this.#accounts = options.accounts ?? (() => Account.findAllOrderedById());
    this.#brokerOf = options.brokerOf ?? getAccountBrokerClient;
  }

  async start(): Promise<void> {
    // Set first, so a broker that does not answer at start-up still lets accounts be followed later.
    this.#timer = setInterval(() => void this.sync(), SYNC_INTERVAL_MS);
    this.#timer.unref();
    await this.sync();
  }

  stop(): void {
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
        .filter(account => !this.#starting.has(account.id))
        .map(async account => {
          this.#starting.add(account.id);
          try {
            await this.#watch(account);
          } catch (error) {
            logger.warn({accountId: account.id, err: error}, 'Stop fills of the account are not reported');
          } finally {
            this.#starting.delete(account.id);
          }
        })
    );
  }

  async #watch(account: AccountAttributes): Promise<void> {
    const broker = this.#brokerOf(account);
    const topic = await broker.watchOrders();
    const heard = (fill: Fill) => {
      if (isStopSale(fill)) {
        void this.#report(account, fill);
      }
    };
    // A poll that failed is retried by the broker; heard here, it does not end the process.
    const failed = (error: unknown) => logger.warn({accountId: account.id, err: error}, 'Watching fills failed');
    broker.on(topic, heard);
    broker.on('error', failed);
    this.#watching.set(account.id, {
      credentials: credentialsOf(account),
      stop: () => {
        broker.off('error', failed);
        broker.unwatchOrders(topic);
      },
    });
  }

  async #report(account: AccountAttributes, fill: Fill): Promise<void> {
    const event = {accountId: account.id, accountName: account.name, fill, kind: 'stopFilled'} as const;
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
