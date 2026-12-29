export type Listener<Message> = (message: Message) => void;
export type Subscriber<Message> = {listener: Listener<Message>; pending?: PromiseWithResolvers<void>};

/** Who listens to which channel of one socket, and who still waits for that socket to log in. */
export class StreamSubscribers<Message> {
  readonly #byChannel = new Map<string, Set<Subscriber<Message>>>();

  get channels(): Iterable<string> {
    return this.#byChannel.keys();
  }

  get isEmpty(): boolean {
    return this.#byChannel.size === 0;
  }

  has(channel: string): boolean {
    return this.#byChannel.has(channel);
  }

  owns(channel: string, subscriber: Subscriber<Message>): boolean {
    return this.#byChannel.get(channel)?.has(subscriber) ?? false;
  }

  isLast(channel: string): boolean {
    return this.#byChannel.get(channel)?.size === 1;
  }

  add(channel: string, listener: Listener<Message>, isPending: boolean): Subscriber<Message> {
    const subscriber: Subscriber<Message> = {listener};
    if (isPending) {
      subscriber.pending = Promise.withResolvers<void>();
    }
    const subscribers = this.#byChannel.get(channel) ?? new Set();
    this.#byChannel.set(channel, subscribers.add(subscriber));
    return subscriber;
  }

  remove(channel: string, subscriber: Subscriber<Message>): void {
    if (this.isLast(channel)) {
      this.#byChannel.delete(channel);
    }
    this.#byChannel.get(channel)?.delete(subscriber);
    subscriber.pending?.reject(new Error('Alpaca subscription cancelled.'));
  }

  publish(channel: string, message: Message): void {
    for (const subscriber of this.#byChannel.get(channel) ?? []) {
      subscriber.listener(message);
    }
  }

  /** The socket is logged in, so nobody waits any longer. */
  confirm(): void {
    for (const subscriber of this.#all()) {
      subscriber.pending?.resolve();
      delete subscriber.pending;
    }
  }

  /** The login failed for good, which ends every subscription. */
  reject(error: unknown): void {
    for (const subscriber of this.#all()) {
      subscriber.pending?.reject(error);
    }
    this.#byChannel.clear();
  }

  #all(): Subscriber<Message>[] {
    return [...this.#byChannel.values()].flatMap(subscribers => [...subscribers]);
  }
}
