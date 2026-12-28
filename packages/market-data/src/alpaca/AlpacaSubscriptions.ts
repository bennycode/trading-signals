import {ms} from 'ms';
import type {EventEmitter} from 'node:events';

/** Either of Alpaca's sockets: market data here, order updates in `@typedtrader/exchange`. */
type Stream = EventEmitter & {close(): void};
type Listener<Message> = (message: Message) => void;
type Subscriber<Message> = {listener: Listener<Message>; pending?: PromiseWithResolvers<void>};

interface Channels<Socket, Message> {
  receive(stream: Socket, publish: (channel: string, message: Message) => void): void;
  subscribe(stream: Socket, channel: string): void;
  unsubscribe?(stream: Socket, channel: string): void;
}

/*
 * Auth failure, auth timeout, symbol limit and insufficient subscription. A connection limit (406)
 * can clear as a previous socket times out, so it gets the same retry as other transient failures.
 */
const permanentErrors = new Set(['402', '404', '405', '409', 'unauthorized']);

/**
 * Alpaca allows one socket per key and feed. Keep the entry while opening and reconnecting too,
 * so concurrent watches always join it. Each watch owns one release, even before authentication.
 */
export function shareAlpacaStream<Socket extends Stream, Message>(channels: Channels<Socket, Message>) {
  const connections = new Map<string, SharedStream<Socket, Message>>();

  return (key: string, open: () => Socket, channel: string, listener: Listener<Message>) => {
    let connection = connections.get(key);
    if (!connection) {
      connection = new SharedStream(channels, open, () => connections.delete(key));
      connections.set(key, connection);
    }
    return connection.subscribe(channel, listener);
  };
}

class SharedStream<Socket extends Stream, Message> {
  readonly #channels: Channels<Socket, Message>;
  readonly #open: () => Socket;
  readonly #forget: () => void;
  readonly #subscribers = new Map<string, Set<Subscriber<Message>>>();
  #stream: Socket | undefined;
  #authenticated = false;
  #retry: NodeJS.Timeout | undefined;

  constructor(channels: Channels<Socket, Message>, open: () => Socket, forget: () => void) {
    this.#channels = channels;
    this.#open = open;
    this.#forget = forget;
  }

  subscribe(channel: string, listener: Listener<Message>) {
    const subscriber: Subscriber<Message> = {listener};
    let subscribers = this.#subscribers.get(channel);
    if (!subscribers) {
      if (this.#stream && this.#authenticated) {
        this.#channels.subscribe(this.#stream, channel);
      }
      subscribers = new Set();
      this.#subscribers.set(channel, subscribers);
    }
    subscribers.add(subscriber);
    if (!this.#authenticated) {
      subscriber.pending = Promise.withResolvers<void>();
    }
    const ready = subscriber.pending?.promise ?? Promise.resolve();
    if (!this.#stream && !this.#retry) {
      this.#connect();
    }
    return {
      ready,
      unsubscribe: () => this.#unsubscribe(channel, subscriber),
    };
  }

  #unsubscribe(channel: string, subscriber: Subscriber<Message>) {
    const subscribers = this.#subscribers.get(channel);
    if (!subscribers?.has(subscriber)) {
      return;
    }
    if (subscribers.size === 1) {
      // If sending fails, keep ownership intact so the caller can retry the release.
      if (this.#stream && this.#authenticated) {
        this.#channels.unsubscribe?.(this.#stream, channel);
      }
      this.#subscribers.delete(channel);
    }
    subscribers.delete(subscriber);
    subscriber.pending?.reject(new Error('Alpaca subscription cancelled.'));
    if (!this.#subscribers.size) {
      this.#close();
    }
  }

  #connect() {
    this.#retry = undefined;
    let stream: Socket;
    try {
      stream = this.#open();
    } catch (error) {
      this.#failed(error);
      return;
    }
    this.#stream = stream;
    stream.on('error', (error: unknown) => {
      if (stream !== this.#stream) {
        return;
      }
      if (this.#authenticated) {
        console.error('Alpaca stream error.', error);
      } else {
        this.#failed(error);
      }
    });

    stream.once('close', () => {
      if (stream !== this.#stream) {
        return;
      }
      this.#stream = undefined;
      if (!this.#authenticated) {
        this.#retryLater();
        return;
      }
      this.#authenticated = false;
      console.error('Alpaca stream closed. Reconnecting.');
      this.#connect();
    });

    stream.once('authenticated', () => {
      if (stream !== this.#stream) {
        return;
      }
      try {
        this.#restore(stream);
      } catch (error) {
        this.#failed(error);
      }
    });
  }

  #restore(stream: Socket) {
    this.#channels.receive(stream, (channel, message) => {
      if (stream === this.#stream) {
        for (const subscriber of this.#subscribers.get(channel) ?? []) {
          subscriber.listener(message);
        }
      }
    });
    // Only current channels are restored. Messages sent during the outage are not replayed.
    for (const channel of this.#subscribers.keys()) {
      this.#channels.subscribe(stream, channel);
    }
    this.#authenticated = true;
    for (const subscribers of this.#subscribers.values()) {
      for (const subscriber of subscribers) {
        subscriber.pending?.resolve();
        delete subscriber.pending;
      }
    }
  }

  #failed(error: unknown) {
    console.error('Alpaca stream login failed.', error);
    if (error && typeof error === 'object' && 'code' in error && permanentErrors.has(String(error.code))) {
      for (const subscribers of this.#subscribers.values()) {
        for (const subscriber of subscribers) {
          subscriber.pending?.reject(error);
        }
      }
      this.#subscribers.clear();
      this.#close();
      return;
    }
    this.#closeSocket();
    this.#retryLater();
  }

  #retryLater() {
    this.#retry = setTimeout(() => this.#connect(), ms('30s'));
  }

  #close() {
    this.#forget();
    clearTimeout(this.#retry);
    this.#closeSocket();
  }

  #closeSocket() {
    const stream = this.#stream;
    this.#stream = undefined;
    stream?.close();
  }
}
