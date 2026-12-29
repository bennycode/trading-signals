import type {AlpacaStream} from './api/AlpacaStream.js';
import type {AlpacaTradingStream} from './api/AlpacaTradingStream.js';

export type Stream = AlpacaStream | AlpacaTradingStream;

export interface Channels<Socket, Message> {
  receive(stream: Socket, publish: (channel: string, message: Message) => void): void;
  subscribe(stream: Socket, channel: string): void;
  unsubscribe?(stream: Socket, channel: string): void;
}

/** Reports what happens to a socket for as long as it is the current one. A replaced socket no longer matters. */
export function reportWhileCurrent(
  stream: Stream,
  isCurrent: () => boolean,
  handlers: {authenticated: () => void; close: () => void; error: (error: unknown) => void}
): void {
  const whileCurrent = (handle: (error: unknown) => void) => (error: unknown) => {
    if (isCurrent()) {
      handle(error);
    }
  };
  stream.on('error', whileCurrent(handlers.error));
  stream.once('close', whileCurrent(handlers.close));
  stream.once('authenticated', whileCurrent(handlers.authenticated));
}
