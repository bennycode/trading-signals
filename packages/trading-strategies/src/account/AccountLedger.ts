import Big from 'big.js';
import {TradingPair} from '@typedtrader/exchange';
import type {Balance, Broker, ExchangeAvailableBalance, Fill, PendingOrder} from '@typedtrader/exchange';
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
  /**
   * Followed instruments whose orders could not be read in time, by `pair.asString('/')`. They are
   * missing from `openOrders`, which says nothing about whether orders are working in them.
   */
  readonly unread: ReadonlySet<string>;
};

/** How long a reading waits for one instrument's orders before leaving it out. */
const ORDER_READ_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not answer within ${ms} ms.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Advice on an instrument another strategy owns, which no amount of waiting makes placeable. */
export class InstrumentOwnedError extends Error {
  constructor(instrument: string, owner: string, asking: string) {
    super(`${instrument} is owned by strategy "${owner}", so strategy "${asking}" cannot trade it.`);
    this.name = 'InstrumentOwnedError';
  }
}

type Reservation = {readonly amount: Big; releasedAt?: number};

/** What may change an instrument while it is that instrument's turn; see {@link AccountLedger.withInstrument}. */
export type InstrumentTurn = {
  /** Makes the strategy the instrument's owner, or confirms it already is. */
  claim(strategyId: string): Promise<void>;
  /** A fresh reading of the instrument's orders and the account's balances, taken in this turn. */
  read(): Promise<AccountSnapshot>;
  /** Gives the instrument up once the strategy holds none of it and has no order left in it. */
  releaseIfIdle(strategyId: string): Promise<void>;
};

/**
 * Everything one broker account holds, read in one place.
 *
 * It is the only reader of the account: every strategy on it decides from the same reading, so there
 * is never a second opinion about a position for two strategies to act on. Concurrent requests for a
 * reading share one, and each is answered by a reading that began after it was asked for, so a
 * caller that has just seen something change is never handed an older one.
 *
 * It also keeps what strategies sharing an account must agree on: which strategy owns each instrument,
 * and how much cash is promised to orders on their way to the broker. Changes to one instrument run
 * one at a time through {@link withInstrument}; different instruments never wait for each other.
 *
 * Cash is promised per currency. A broker that funds an order in one currency from cash it converts
 * from another, as IBKR does, is not covered: a promise of dollars does not reduce what it reports as
 * spendable in euros.
 */
export class AccountLedger {
  readonly #broker: LedgerBroker;
  readonly #store: OwnershipStore;
  readonly #followed = new Map<string, TradingPair>();
  #owners = new Map<string, string>();
  readonly #reserved = new Map<string, Reservation[]>();
  readonly #instrumentTurns = new Map<string, Promise<unknown>>();
  readonly #fillListeners = new Set<(fill: Fill) => void>();
  #fillTopic: string | undefined;
  #starting: Promise<void> | undefined;
  #running: Promise<AccountSnapshot> | undefined;
  #queued: Promise<AccountSnapshot> | undefined;
  /** Counts balance reads and releases, so a read can tell which releases happened while it waited. */
  #clock = 0;
  /** Balance reads waiting for the broker, per counter currency. */
  readonly #readsInFlight = new Map<string, number>();

  constructor(options: {broker: LedgerBroker; store: OwnershipStore}) {
    this.#broker = options.broker;
    this.#store = options.store;
  }

  /** Starting and stopping, one after the other, so an overlap can never leave two subscriptions. */
  #lifecycle: Promise<unknown> = Promise.resolve();

  /** Loads the owners and subscribes to the account's fills, once however often it is called. */
  start(): Promise<void> {
    // A start that failed is forgotten, so the next call tries again rather than repeating the failure.
    this.#starting ??= this.#inLifecycle(() => this.#subscribe()).catch((error: unknown) => {
      this.#starting = undefined;
      throw error;
    });
    return this.#starting;
  }

  #inLifecycle<T>(step: () => Promise<T>): Promise<T> {
    const next = this.#lifecycle.then(step, step);
    this.#lifecycle = next.catch(() => undefined);
    return next;
  }

  async #subscribe(): Promise<void> {
    this.#owners = new Map(await this.#store.owners());
    this.#fillTopic = await this.#broker.watchOrders();
    this.#broker.on(this.#fillTopic, this.#onFill);
  }

  /** Runs after a start under way, so its subscription is the one ended. */
  stop(): Promise<void> {
    this.#starting = undefined;
    return this.#inLifecycle(async () => {
      if (this.#fillTopic) {
        this.#broker.off(this.#fillTopic, this.#onFill);
        this.#broker.unwatchOrders(this.#fillTopic);
        this.#fillTopic = undefined;
      }
    });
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

  /** When each order read still under way began, by instrument, so a stalled one is not joined by more. */
  readonly #orderReads = new Map<string, Set<number>>();

  /**
   * An instrument's open orders, from a read started now, so it lists everything placed before it was
   * asked for. While an earlier read of the instrument has stalled past {@link ORDER_READ_TIMEOUT_MS},
   * it fails at once rather than starting another: a broker that retries forever would otherwise
   * collect one request per attempt.
   */
  #openOrders(pair: TradingPair): Promise<PendingOrder[]> {
    const instrument = pair.asString('/');
    const now = Date.now();
    const underWay = this.#orderReads.get(instrument) ?? new Set<number>();
    if ([...underWay].some(startedAt => now - startedAt >= ORDER_READ_TIMEOUT_MS)) {
      return Promise.reject(new Error(`${instrument} orders are still not answering.`));
    }
    // Its own token, so two reads begun in the same millisecond are still told apart.
    const token = now + underWay.size / 1000;
    underWay.add(token);
    this.#orderReads.set(instrument, underWay);
    const read = this.#broker.getOpenOrders(pair);
    const forget = () => {
      underWay.delete(token);
      if (underWay.size === 0 && this.#orderReads.get(instrument) === underWay) {
        this.#orderReads.delete(instrument);
      }
    };
    void read.then(forget, forget);
    return withTimeout(read, ORDER_READ_TIMEOUT_MS, `${instrument} orders`);
  }

  /** Leaves the instrument's orders out of readings, once nothing depends on them any more. */
  unfollow(pair: TradingPair): void {
    this.#followed.delete(pair.asString('/'));
  }

  read(): Promise<AccountSnapshot> {
    // Asked for while a reading is already waiting to start: that one began after this ask too.
    if (this.#queued) {
      return this.#queued;
    }
    const run = (): Promise<AccountSnapshot> => {
      this.#queued = undefined;
      const reading: Promise<AccountSnapshot> = this.#readNow([...this.#followed.values()]).finally(() => {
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

  /**
   * A reading of the instruments' orders and the balances. `strict` fails when an instrument's orders
   * cannot be read, for the one instrument a turn is about; otherwise such an instrument is left out of
   * the reading, so one that cannot be read never blocks every other reading on the account.
   */
  async #readNow(pairs: readonly TradingPair[], strict = false): Promise<AccountSnapshot> {
    /*
     * Orders first, balances after. An order that fills between the two reads is then either still
     * listed or already in the balances, never in neither, which would make a live position look
     * like an instrument with nothing in it.
     */
    const orders = await Promise.allSettled(pairs.map(pair => this.#openOrders(pair)));
    // A turn that cannot read its instrument fails here, without waiting for the balances too.
    const failed = orders.find(read => read.status === 'rejected');
    if (strict && failed?.status === 'rejected') {
      throw failed.reason;
    }
    const balances = await withTimeout(this.#broker.listBalances(), ORDER_READ_TIMEOUT_MS, 'Balances');
    const openOrders = new Map<string, readonly PendingOrder[]>();
    const unread = new Set<string>();
    for (const [index, pair] of pairs.entries()) {
      const read = orders[index];
      if (read?.status === 'fulfilled') {
        openOrders.set(pair.asString('/'), read.value);
      } else if (strict) {
        throw read?.reason;
      } else {
        unread.add(pair.asString('/'));
      }
    }
    return {balances, openOrders, unread};
  }

  /**
   * Runs `change` once every earlier change to the same instrument has finished, so placing, claiming
   * and giving up one instrument never interleave. Other instruments carry on meanwhile. `change` is
   * handed the instrument's turn, through which it claims or gives the instrument up without waiting
   * for itself.
   */
  withInstrument<T>(pair: TradingPair, change: (turn: InstrumentTurn) => Promise<T>): Promise<T> {
    const instrument = pair.asString('/');
    const run = async () => {
      let open = true;
      // Kept by the change past its turn, it would change the instrument with nothing serialising it.
      const during =
        <A extends unknown[]>(act: (...args: A) => Promise<void>) =>
        (...args: A) =>
          open ? act(...args) : Promise.reject(new Error(`The turn on ${instrument} is over.`));
      try {
        return await change({
          claim: during(id => this.#claim(pair, id)),
          read: () =>
            open ? this.#readNow([pair], true) : Promise.reject(new Error(`The turn on ${instrument} is over.`)),
          releaseIfIdle: during(id => this.#releaseIfIdle(pair, id)),
        });
      } finally {
        open = false;
      }
    };
    const previous = this.#instrumentTurns.get(instrument) ?? Promise.resolve();
    const turn = previous.then(run, run);
    const settled = turn.then(
      () => undefined,
      () => undefined
    );
    this.#instrumentTurns.set(instrument, settled);
    void settled.then(() => {
      if (this.#instrumentTurns.get(instrument) === settled) {
        this.#instrumentTurns.delete(instrument);
      }
    });
    return turn;
  }

  /**
   * Gives up every instrument a strategy owns, whatever it holds there, once it is removed for good.
   * What it held is nobody's from then on, so no strategy takes it over as its own.
   */
  async disown(strategyId: string, except: ReadonlySet<string> = new Set()): Promise<void> {
    await this.start();
    for (const pair of this.ownedBy(strategyId).filter(owned => !except.has(owned.asString('/')))) {
      await this.withInstrument(pair, async () => {
        const instrument = pair.asString('/');
        if (this.#owners.get(instrument) === strategyId) {
          await this.#store.removeOwner(instrument);
          this.#owners.delete(instrument);
        }
      });
    }
  }

  /** Who owns the instrument, as of the owners loaded by {@link start}. */
  ownerOf(pair: TradingPair): string | undefined {
    return this.#owners.get(pair.asString('/'));
  }

  /** Every instrument the strategy owns, as of the owners loaded by {@link start}. */
  ownedBy(strategyId: string): TradingPair[] {
    return [...this.#owners]
      .filter(([, owner]) => owner === strategyId)
      .map(([instrument]) => TradingPair.fromString(instrument, '/'));
  }

  /** {@link InstrumentTurn.claim}, in a turn of its own. */
  claim(pair: TradingPair, strategyId: string): Promise<void> {
    return this.withInstrument(pair, turn => turn.claim(strategyId));
  }

  /** {@link InstrumentTurn.releaseIfIdle}, in a turn of its own. */
  releaseIfIdle(pair: TradingPair, strategyId: string): Promise<void> {
    return this.withInstrument(pair, turn => turn.releaseIfIdle(strategyId));
  }

  async #claim(pair: TradingPair, strategyId: string): Promise<void> {
    // Before the owners are loaded, an instrument owned since before a restart would look free.
    await this.start();
    const instrument = pair.asString('/');
    const owner = this.#owners.get(instrument);
    if (owner === strategyId) {
      return;
    }
    if (owner !== undefined) {
      throw new InstrumentOwnedError(instrument, owner, strategyId);
    }
    await this.#store.setOwner(instrument, strategyId);
    this.#owners.set(instrument, strategyId);
  }

  /** Decided from a fresh reading of the instrument, so an order placed a moment ago is always seen. */
  async #releaseIfIdle(pair: TradingPair, strategyId: string): Promise<void> {
    await this.start();
    const instrument = pair.asString('/');
    if (this.#owners.get(instrument) !== strategyId) {
      return;
    }
    const {balances, openOrders} = await this.#readNow([pair], true);
    const held = balances.find(balance => balance.currency === pair.base);
    const quantity = new Big(held?.available ?? 0).plus(held?.hold ?? 0);
    if (quantity.eq(0) && (openOrders.get(instrument) ?? []).length === 0) {
      await this.#store.removeOwner(instrument);
      this.#owners.delete(instrument);
    }
  }

  /**
   * What an order on the instrument may spend, with the part it takes promised to it until it reaches
   * the broker and the broker holds it itself. `take` is given what is spendable and returns how much
   * of the counter currency the order will use.
   *
   * Reading what is spendable and promising part of it happen as one step: after the broker answers,
   * nothing else runs until the promise is made. Two strategies buying at once are therefore sized one
   * after the other, the second against what the first did not take. A promise released while this
   * read was in flight still counts against it, since the broker may have answered before the order
   * it was released for arrived.
   *
   * Spendable is asked of the broker rather than taken from a reading, because a broker can fund an
   * order from cash it converts as it fills, which a reading does not list in the order's currency.
   * Call the returned `release` once the broker has the order, since from then on what it reports as
   * spendable already leaves the order's cash out. It is safe to call more than once.
   */
  async takeSpendable(
    pair: TradingPair,
    take: (spendable: ExchangeAvailableBalance) => Big
  ): Promise<{release: () => void; spendable: ExchangeAvailableBalance}> {
    const startedAt = ++this.#clock;
    const currency = pair.counter;
    this.#readsInFlight.set(currency, (this.#readsInFlight.get(currency) ?? 0) + 1);
    let available: ExchangeAvailableBalance;
    try {
      available = await this.#broker.getAvailableBalances(pair);
    } finally {
      this.#readsInFlight.set(currency, (this.#readsInFlight.get(currency) ?? 1) - 1);
    }
    const reservations = this.#reserved.get(pair.counter) ?? [];
    const promised = reservations
      .filter(reservation => reservation.releasedAt === undefined || reservation.releasedAt > startedAt)
      .reduce((sum, reservation) => sum.plus(reservation.amount), new Big(0));
    const counter = available.counter.minus(promised);
    const spendable = {base: available.base, counter: counter.gt(0) ? counter : new Big(0)};
    const reservation: Reservation = {amount: new Big(take(spendable))};
    reservations.push(reservation);
    this.#reserved.set(pair.counter, reservations);
    this.#forgetSettledReleases(currency, reservations);
    return {
      release: () => {
        reservation.releasedAt ??= ++this.#clock;
        this.#forgetSettledReleases(currency, reservations);
      },
      spendable,
    };
  }

  /** A released promise matters only to reads of its currency in flight when it was released. */
  #forgetSettledReleases(currency: string, reservations: Reservation[]): void {
    if ((this.#readsInFlight.get(currency) ?? 0) > 0) {
      return;
    }
    for (let index = reservations.length - 1; index >= 0; index--) {
      if (reservations[index]?.releasedAt !== undefined) {
        reservations.splice(index, 1);
      }
    }
  }
}
