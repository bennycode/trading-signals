import type {EventEmitter} from 'node:events';

/** Local ownership of pending and active watches. A topic can leave while its socket is still opening. */
export class AlpacaTopics {
  readonly #owner: EventEmitter;
  readonly #releases = new Map<string, () => void>();
  #pending = new AbortController();

  constructor(owner: EventEmitter) {
    this.#owner = owner;
  }

  get signal(): AbortSignal {
    return this.#pending.signal;
  }

  add(topicId: string, release: () => void) {
    this.#releases.set(topicId, release);
    return topicId;
  }

  async watch(
    topicId: string,
    subscription: {ready: Promise<void>; unsubscribe(): void},
    signal: AbortSignal = this.signal
  ) {
    const {ready, unsubscribe} = subscription;
    this.add(topicId, unsubscribe);
    const cancel = () => this.unwatch(topicId);
    signal.addEventListener('abort', cancel, {once: true});
    try {
      await ready;
      signal.throwIfAborted();
      return topicId;
    } catch (error) {
      this.unwatch(topicId);
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  unwatch(topicId: string) {
    const release = this.#releases.get(topicId);
    if (!release) {
      return;
    }
    release();
    this.#releases.delete(topicId);
    this.#owner.removeAllListeners(topicId);
  }

  disconnect() {
    this.#pending.abort();
    this.#pending = new AbortController();
    for (const topicId of this.#releases.keys()) {
      this.unwatch(topicId);
    }
  }
}
