import {shareAlpacaStream} from './AlpacaSubscriptions.js';
import {AlpacaStream, type AlpacaStreamCredentials} from './api/AlpacaStream.js';
import type {MinuteBarMessage, StreamMessage} from './api/schema/StreamSchema.js';

const subscribe = shareAlpacaStream<AlpacaStream, MinuteBarMessage>({
  receive(stream, publish) {
    stream.on('message', (message: StreamMessage) => {
      if (message.T === 'b') {
        publish(message.S, message);
      }
    });
  },
  subscribe: (stream, symbol) => stream.subscribe('bars', [symbol]),
  unsubscribe: (stream, symbol) => stream.unsubscribe('bars', [symbol]),
});

/** @see https://docs.alpaca.markets/docs/real-time-stock-pricing-data#minute-bars-bars */
export function subscribeToBars(
  credentials: AlpacaStreamCredentials,
  source: string,
  symbol: string,
  listener: (bar: MinuteBarMessage) => void
) {
  return subscribe(`${credentials.apiKey}:${source}`, () => new AlpacaStream(credentials, source), symbol, listener);
}
