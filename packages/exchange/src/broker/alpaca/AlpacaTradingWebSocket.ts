import {shareAlpacaStream} from '@typedtrader/market-data/alpaca';
import {AlpacaTradingStream, type AlpacaTradingStreamCredentials} from './api/AlpacaTradingStream.js';
import {TradeUpdateMessageSchema, type TradeUpdateMessage} from './api/schema/TradingStreamSchema.js';

const subscribe = shareAlpacaStream<AlpacaTradingStream, TradeUpdateMessage>({
  receive(stream, publish) {
    stream.on('trade_update', (data: unknown) => {
      const parsed = TradeUpdateMessageSchema.safeParse(data);
      if (parsed.success) {
        publish('trade_updates', parsed.data);
      } else {
        console.warn('Failed to parse trade update:', parsed.error);
      }
    });
  },
  subscribe: (stream, channel) => stream.listen([channel]),
});

/** The trading stream has one channel per account. Paper and live use separate hosts. */
export function subscribeToTradeUpdates(
  credentials: AlpacaTradingStreamCredentials,
  listener: (message: TradeUpdateMessage) => void
) {
  const key = `${credentials.usePaperTrading ? 'paper' : 'live'}:${credentials.apiKey}`;
  return subscribe(key, () => new AlpacaTradingStream(credentials), 'trade_updates', listener);
}
