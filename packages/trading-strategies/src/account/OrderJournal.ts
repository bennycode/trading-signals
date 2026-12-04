/**
 * The order a strategy has in one slot of one instrument, written before it is sent.
 *
 * `placing` means the order may or may not have reached the broker: the answer has not come back, or
 * never did. `placed` means the broker answered with the order's id. `cancelling` means a cancel was
 * sent and the order has not yet been seen to leave the book.
 */
export type JournalEntry = {
  readonly clientOrderId: string;
  readonly instrument: string;
  readonly orderId?: string;
  /** Cash promised to a buy while it may be on its way, in the instrument's counter currency. */
  readonly reserved?: string;
  readonly slot: string;
  readonly status: 'cancelling' | 'placed' | 'placing';
  readonly strategyId: string;
  /** When the entry was last written, in milliseconds, which bounds how long an unanswered one waits. */
  readonly writtenAt: number;
};

/**
 * What every strategy has asked to have working, kept across restarts and written before an order is
 * sent. A placement whose answer was lost, by a timeout or a crash, is found again through it rather
 * than sent a second time.
 */
export type OrderJournal = {
  /** The current entry of every slot on the instrument. */
  entries(instrument: string): Promise<readonly JournalEntry[]>;
  /** Every entry on the account. */
  all(): Promise<readonly JournalEntry[]>;
  /** Replaces the entry of the slot the entry is for. */
  write(entry: JournalEntry): Promise<void>;
  remove(entry: Pick<JournalEntry, 'instrument' | 'slot' | 'strategyId'>): Promise<void>;
};

const slotOf = (entry: Pick<JournalEntry, 'instrument' | 'slot' | 'strategyId'>) =>
  JSON.stringify([entry.instrument, entry.strategyId, entry.slot]);

/** A journal that lives as long as the process, for backtests and tests. */
export class InMemoryOrderJournal implements OrderJournal {
  readonly #entries = new Map<string, JournalEntry>();

  async entries(instrument: string): Promise<readonly JournalEntry[]> {
    return [...this.#entries.values()].filter(entry => entry.instrument === instrument);
  }

  async all(): Promise<readonly JournalEntry[]> {
    return [...this.#entries.values()];
  }

  async write(entry: JournalEntry): Promise<void> {
    this.#entries.set(slotOf(entry), entry);
  }

  async remove(entry: Pick<JournalEntry, 'instrument' | 'slot' | 'strategyId'>): Promise<void> {
    this.#entries.delete(slotOf(entry));
  }
}
