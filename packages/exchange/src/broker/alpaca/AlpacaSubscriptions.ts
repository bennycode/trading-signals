import {SharedStream} from './SharedStream.js';
import type {Channels, Stream} from './streamChannels.js';
import type {Listener} from './StreamSubscribers.js';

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
