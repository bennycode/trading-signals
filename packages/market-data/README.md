# @typedtrader/market-data

Typed candles and market data providers for TypeScript. It defines what a candle and a trading pair are, how to fetch prices, and how to turn small candles into larger ones. It works without a broker.

## Installation

```sh
npm install @typedtrader/market-data
```

The package is ESM-only and targets the latest Node.js LTS.

## Where to find what

| I want to… | Use |
| --- | --- |
| Describe or validate a candle | `Candle`, `CandleSchema` |
| Name an instrument and its currency | `TradingPair` |
| Fetch candles from a provider | `AlpacaMarketData`, `AlphaVantageMarketData`, `EODHDMarketData` |
| Stream live candles | `AlpacaMarketData` |
| Add my own provider | `MarketDataSource` |
| Turn one-minute candles into larger ones | `CandleBatcher` |
| Validate candles in the browser | `@typedtrader/market-data/schemas` |
| Get sample candles for tests | [@typedtrader/candles](../candles) |
| Get candles from Interactive Brokers | [@typedtrader/exchange](../exchange), because that feed needs the broker's login session |

## Fetch candles

```ts
import {AlpacaMarketData, TradingPair} from '@typedtrader/market-data';

const marketData = new AlpacaMarketData({apiKey: 'ALPACA_API_KEY', apiSecret: 'ALPACA_API_SECRET'});
const pair = new TradingPair('AAPL', 'USD');
const oneDay = 24 * 60 * 60 * 1000;

// The 50 most recent finished daily candles, oldest first
const candles = await marketData.getRecentCandles(pair, 50, oneDay);
console.log(candles.at(-1)?.close);
```

| Provider | Candle sizes | Live stream | Symbols |
| --- | --- | :-: | --- |
| [Alpaca](https://docs.alpaca.markets/us/docs/about-market-data-api) | One minute to one day | ✅ | US stocks, ETFs and crypto, e.g. `AAPL` or `BTC` |
| [Alpha Vantage](https://www.alphavantage.co/documentation/) | Daily, weekly | ❌ | Xetra listings end in `.DEX`, e.g. `ALV.DEX` |
| [EODHD](https://eodhd.com/financial-apis/api-for-historical-data-and-volumes) | Daily, weekly, monthly | ❌ | Always with the exchange, e.g. `ALV.XETRA` or `AAPL.US` |

`watchCandles` rejects for a provider without a live stream. Poll `getLatestCandle` instead.

## Stream live candles

```ts
import {AlpacaMarketData, type Candle, TradingPair} from '@typedtrader/market-data';

const marketData = new AlpacaMarketData({apiKey: 'ALPACA_API_KEY', apiSecret: 'ALPACA_API_SECRET'});

const topic = await marketData.watchCandles(new TradingPair('AAPL', 'USD'), 60_000, new Date().toISOString());
marketData.on(topic, (candle: Candle) => console.log(candle.close));

// Closes the stream when you are done
process.once('SIGINT', () => marketData.disconnect());
```

## Batch candles

```ts
import {type Candle, CandleBatcher} from '@typedtrader/market-data';

declare const oneMinuteCandles: Candle[];

const fiveMinutes = 5 * 60 * 1000;
const batched = CandleBatcher.batchMany(oneMinuteCandles, fiveMinutes);
```

## Bring your own provider

Extend `MarketDataSource` and implement its abstract methods. `getRecentCandles` and `getLatestCandle` then work without further code, and any broker from [@typedtrader/exchange](../exchange) accepts your source as its `marketData`.

```ts
import {type Candle, type CandleImportRequest, MarketDataSource, type TradingPair} from '@typedtrader/market-data';

declare function fetchBars(symbol: string, from: string, to: string): Promise<Candle[]>;

export class MyMarketData extends MarketDataSource {
  getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    return fetchBars(pair.base, request.startTimeFirstCandle, request.startTimeLastCandle);
  }

  protected getNewestCandles(pair: TradingPair, intervalInMillis: number): Promise<Candle[]> {
    const now = Date.now();
    // Reaches back far enough to include finished candles across weekends and holidays
    const from = now - Math.max(intervalInMillis * 10, 7 * 24 * 60 * 60 * 1000);
    return fetchBars(pair.base, new Date(from).toISOString(), new Date(now).toISOString());
  }

  watchCandles(): Promise<string> {
    return Promise.reject(new Error('This provider has no candle stream.'));
  }

  unwatchCandles(): void {}

  disconnect(): void {}
}
```

## License

This project is [MIT](./LICENSE) licensed.
