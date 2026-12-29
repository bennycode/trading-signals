import {ms} from 'ms';
import {StreamSubscribers, type Listener, type Subscriber} from './StreamSubscribers.js';

import {isPermanentLoginError} from './isPermanentLoginError.js';
import {reportWhileCurrent, type Channels, type Stream} from './streamChannels.js';

/** One socket, reopened when it drops, and the subscriptions that ride on it. */
export class SharedStream<Socket extends Stream, Message> {
  readonly #channels: Channels<Socket, Message>;
  readonly #open: () => Socket;
  readonly #forget: () => void;
  readonly #subscribers = new StreamSubscribers<Message>();
  #stream: Socket | undefined;
  #authenticated = false;
  #retry: NodeJS.Timeout | undefined;

  constructor(channels: Channels<Socket, Message>, open: () => Socket, forget: () => void) {
    this.#channels = channels;
    this.#open = open;
    this.#forget = forget;
  }

  subscribe(channel: string, listener: Listener<Message>) {
    if (this.#authenticated && this.#stream && !this.#subscribers.has(channel)) {
      this.#channels.subscribe(this.#stream, channel);
    }
    const subscriber = this.#subscribers.add(channel, listener, !this.#authenticated);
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
    if (!this.#subscribers.owns(channel, subscriber)) {
      return;
    }
    // If sending fails, keep ownership intact so the caller can retry the release.
    if (this.#stream && this.#authenticated && this.#subscribers.isLast(channel)) {
      this.#channels.unsubscribe?.(this.#stream, channel);
    }
    this.#subscribers.remove(channel, subscriber);
    if (this.#subscribers.isEmpty) {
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
    reportWhileCurrent(stream, () => stream === this.#stream, {
      authenticated: () => this.#restore(stream),
      close: () => this.#closed(),
      error: error => this.#errored(error),
    });
  }

  #errored(error: unknown) {
    if (this.#authenticated) {
      console.error('Alpaca stream error.', error);
    } else {
      this.#failed(error);
    }
  }

  #closed() {
    this.#stream = undefined;
    if (!this.#authenticated) {
      this.#retryLater();
      return;
    }
    this.#authenticated = false;
    console.error('Alpaca stream closed. Reconnecting.');
    this.#connect();
  }

  #restore(stream: Socket) {
    try {
      this.#listen(stream);
    } catch (error) {
      this.#failed(error);
    }
  }

  #listen(stream: Socket) {
    this.#channels.receive(stream, (channel, message) => {
      if (stream === this.#stream) {
        this.#subscribers.publish(channel, message);
      }
    });
    // Only current channels are restored. Messages sent during the outage are not replayed.
    for (const channel of this.#subscribers.channels) {
      this.#channels.subscribe(stream, channel);
    }
    this.#authenticated = true;
    this.#subscribers.confirm();
  }

  #failed(error: unknown) {
    console.error('Alpaca stream login failed.', error);
    if (isPermanentLoginError(error)) {
      this.#subscribers.reject(error);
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
