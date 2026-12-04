import Big from 'big.js';
import type {Balance, Broker, ExchangeAvailableBalance, Fill, PendingOrder, TradingPair} from '@typedtrader/exchange';
import type {OwnershipStore} from './OwnershipStore.js';

export type LedgerBroker = Pick<
  Broker,
  'getAvailableBalances' | 'getOpenOrders' | 'listBalances' | 'off' | 'on' | 'unwatchOrders' | 'watchOrders'
>;

/** One reading of the account, taken at one moment. */
export type AccountSnapshot = {
  readonly balances: readonly Balance[];
  /** The open orders of every instrument the ledger follows, by `pair.asString('/')`. */
  readonly openOrders: ReadonlyMap<string, readonly PendingOrder[]>;
};

/** Advice on an instrument another strategy owns, which no amount of waiting makes placeable. */
export class InstrumentOwnedError extends Error {
  constructor(instrument: string, owner: string, asking: string) {
    super(`${instrument} is owned by strategy "${owner}", so strategy "${asking}" cannot trade it.`);
    this.name = 'InstrumentOwnedError';
  }
}

/**
 * Everything one broker account holds, read in one place.
 *
 * It is the only reader of the account: every strategy on it decides from the same reading, so there
 * is never a second opinion about a position for two strategies to act on. Concurrent requests for a
 * reading share one, and each is answered by a reading that began after it was asked for, so a
 * caller that has just seen something change is never handed an older one.
 *
 * It also owns the two things strategies sharing an account must agree on: which strategy owns which
 * instrument, and how much cash is promised to orders that are on their way to the broker.
 */
export class AccountLedger {
  readonly #broker: LedgerBroker;
  readonly #store: OwnershipStore;
  readonly #followed = new Map<string, TradingPair>();
  #owners = new Map<string, string>();
  readonly #reserved = new Map<string, Big[]>();
  readonly #fillListeners = new Set<(fill: Fill) => void>();
  #fillTopic: string | undefined;
  #running: Promise<AccountSnapshot> | undefined;
  #queued: Promise<AccountSnapshot> | undefined;

  constructor(options: {broker: LedgerBroker; store: OwnershipStore}) {
    this.#broker = options.broker;
    this.#store = options.store;
  }

  #starting: Promise<void> | undefined;

  /** Safe to call more than once: there is only ever one subscription to the account's fills. */
  start(): Promise<void> {
    this.#starting ??= this.#subscribe();
    return this.#starting;
  }

  async #subscribe(): Promise<void> {
    this.#owners = new Map(await this.#store.owners());
    this.#fillTopic = await this.#broker.watchOrders();
    this.#broker.on(this.#fillTopic, this.#onFill);
  }

  stop(): void {
    if (this.#fillTopic) {
      this.#broker.off(this.#fillTopic, this.#onFill);
      this.#broker.unwatchOrders(this.#fillTopic);
      this.#fillTopic = undefined;
    }
    this.#starting = undefined;
  }

  readonly #onFill = (fill: Fill): void => {
    for (const listener of this.#fillListeners) {
      listener(fill);
    }
  };

  /** Hears every fill on the account. Returns the call that stops it. */
  onFill(listener: (fill: Fill) => void): () => void {
    this.#fillListeners.add(listener);
    return () => this.#fillListeners.delete(listener);
  }

  /** Includes the instrument's open orders in every reading from now on. */
  follow(pair: TradingPair): void {
    this.#followed.set(pair.asString('/'), pair);
  }

  read(): Promise<AccountSnapshot> {
    // Asked for while a reading is already waiting to start: that one began after this ask too.
    if (this.#queued) {
      return this.#queued;
    }
    const run = (): Promise<AccountSnapshot> => {
      this.#queued = undefined;
      const reading: Promise<AccountSnapshot> = this.#readNow().finally(() => {
        if (this.#running === reading) {
          this.#running = undefined;
        }
      });
      this.#running = reading;
      return reading;
    };
    if (!this.#running) {
      return run();
    }
    const queued = this.#running.then(run, run);
    this.#queued = queued;
    return queued;
  }

  async #readNow(): Promise<AccountSnapshot> {
    const pairs = [...this.#followed.values()];
    /*
     * Orders first, balances after. An order that fills between the two reads is then either still
     * listed or already in the balances, never in neither, which would make a live position look
     * like an instrument with nothing in it.
     */
    const orders = await Promise.all(pairs.map(pair => this.#broker.getOpenOrders(pair)));
    const balances = await this.#broker.listBalances();
    return {
      balances,
      openOrders: new Map(pairs.map((pair, index) => [pair.asString('/'), orders[index] ?? []])),
    };
  }

  ownerOf(pair: TradingPair): string | undefined {
    return this.#owners.get(pair.asString('/'));
  }

  /** Makes the strategy the instrument's owner, or confirms it already is. */
  async claim(pair: TradingPair, strategyId: string): Promise<void> {
    const instrument = pair.asString('/');
    const owner = this.#owners.get(instrument);
    if (owner === strategyId) {
      return;
    }
    if (owner !== undefined) {
      throw new InstrumentOwnedError(instrument, owner, strategyId);
    }
    // Taken before persisting, in the same step as the check, so two claims at once cannot both win.
    this.#owners.set(instrument, strategyId);
    try {
      await this.#store.setOwner(instrument, strategyId);
    } catch (error) {
      this.#owners.delete(instrument);
      throw error;
    }
  }

  /**
   * Gives the instrument up once the strategy holds none of it and has no order left in it, so
   * another strategy can trade it. Ownership lasts exactly as long as there is something to own.
   */
  async releaseIfIdle(pair: TradingPair, strategyId: string, snapshot: AccountSnapshot): Promise<void> {
    const instrument = pair.asString('/');
    if (this.#owners.get(instrument) !== strategyId) {
      return;
    }
    // A reading that did not cover the instrument says nothing about its orders.
    const working = snapshot.openOrders.get(instrument);
    if (working === undefined) {
      return;
    }
    const held = snapshot.balances.find(balance => balance.currency === pair.base);
    const quantity = new Big(held?.available ?? 0).plus(held?.hold ?? 0);
    if (quantity.eq(0) && working.length === 0) {
      this.#owners.delete(instrument);
      await this.#store.removeOwner(instrument);
    }
  }

  /**
   * What an order on the instrument may spend, with the part it takes promised to it until it reaches
   * the broker and the broker holds it itself. `take` is given what is spendable and returns how much
   * of the counter currency the order will use.
   *
   * Reading what is spendable and promising part of it happen as one step: after the broker answers,
   * nothing else runs until the promise is made. Two strategies buying at once are therefore sized one
   * after the other, the second against what the first did not take.
   *
   * Spendable is asked of the broker rather than taken from a reading, because a broker can fund an
   * order from cash it converts as it fills, which a reading does not list in the order's currency.
   * The returned `release` is safe to call more than once.
   */
  async takeSpendable(
    pair: TradingPair,
    take: (spendable: ExchangeAvailableBalance) => Big
  ): Promise<{release: () => void; spendable: ExchangeAvailableBalance}> {
    const available = await this.#broker.getAvailableBalances(pair);
    const reservations = this.#reserved.get(pair.counter) ?? [];
    const promised = reservations.reduce((sum, amount) => sum.plus(amount), new Big(0));
    const counter = available.counter.minus(promised);
    const spendable = {base: available.base, counter: counter.gt(0) ? counter : new Big(0)};
    // Its own object, so releasing it can never release another order's promise by mistake.
    const reservation = new Big(take(spendable));
    reservations.push(reservation);
    this.#reserved.set(pair.counter, reservations);
    return {
      release: () => {
        const index = reservations.indexOf(reservation);
        if (index !== -1) {
          reservations.splice(index, 1);
        }
      },
      spendable,
    };
  }
}
