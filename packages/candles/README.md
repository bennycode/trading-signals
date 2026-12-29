# @typedtrader/candles

Ready-to-use candle data for testing trading strategies and technical indicators. The datasets cover rising, falling, and sideways markets, so you can see how your code behaves in each one without connecting to a broker.

## Installation

```sh
npm install @typedtrader/candles
```

The package is ESM-only and has no runtime dependencies.

## Usage

Look up a dataset by its ID and feed the candles into an indicator from [`trading-signals`](https://www.npmjs.com/package/trading-signals):

```ts
import {getDataset} from '@typedtrader/candles';
import {SMA} from 'trading-signals';

const sma = new SMA(20);
const candles = getDataset('uptrend-stx')?.candles ?? [];

for (const candle of candles) {
  sma.add(Number(candle.close));
}

console.log(sma.getResult());
```

Or pick every dataset for a certain market direction:

```ts
import {datasets} from '@typedtrader/candles';

const fallingMarkets = datasets.filter(dataset => dataset.regime === 'bear');

for (const {name, candles} of fallingMarkets) {
  console.log(name, candles.length);
}
```

## Datasets

`getDataset` and `datasets` give you access to these:

| ID               | Market                        | Direction (`regime`) | Interval | Candles | Period       |
| ---------------- | ----------------------------- | -------------------- | -------- | ------- | ------------ |
| `uptrend`        | Synthetic                     | `bull`               | 1 day    | 40      | Sep–Oct 2025 |
| `downtrend`      | Synthetic                     | `bear`               | 1 day    | 40      | Sep–Oct 2025 |
| `sideways`       | Synthetic                     | `sideways`           | 1 day    | 40      | Sep–Oct 2025 |
| `uptrend-slv`    | iShares Silver Trust (SLV)    | `bull`               | 1 hour   | 177     | Jan 2026     |
| `uptrend-stx`    | Seagate (STX)                 | `bull`               | 1 day    | 106     | Jan–Jun 2026 |
| `downtrend-msft` | Microsoft (MSFT)              | `bear`               | 1 hour   | 162     | Jan 2026     |
| `sideways-pg`    | Procter & Gamble (PG)         | `sideways`           | 1 hour   | 154     | Oct 2025     |
| `urth-2022`      | iShares MSCI World ETF (URTH) | `bear`               | 1 hour   | 1,388   | 2022         |
| `urth-2024`      | iShares MSCI World ETF (URTH) | `bull`               | 1 hour   | 1,235   | 2024         |
| `urth-2025`      | iShares MSCI World ETF (URTH) | `bull`               | 1 hour   | 1,549   | 2025         |

The synthetic datasets are made up to show a clear market direction. Their candles are labeled ETH/USD, but the prices are not real.

### One-minute candles

These files are several megabytes each, so they are not part of `datasets`. Import them directly:

```ts
import candles from '@typedtrader/candles/json/amd-2026-q1-1m.json' with {type: 'json'};

console.log(candles.length);
```

| File                   | Market             | Candles | Period              |
| ---------------------- | ------------------ | ------- | ------------------- |
| `amd-2026-q1-1m.json`  | AMD                | 23,683  | Jan 7 – Apr 7, 2026 |
| `intc-2026-q1-1m.json` | Intel (INTC)       | 24,508  | Jan 7 – Apr 7, 2026 |
| `btc-2021-1m.json`     | Bitcoin (BTC/USDT) | 10,080  | Feb 19–25, 2021     |

## Candle format

Prices and volume are strings, which keeps their exact decimal values. Convert them with `Number()` or a decimal library such as [big.js](https://github.com/MikeMcl/big.js) before calculating.

```json
{
  "base": "AMD",
  "close": "209.545",
  "counter": "USD",
  "high": "211.81",
  "low": "208.37",
  "open": "211.81",
  "openTimeInISO": "2026-01-07T14:30:00.000Z",
  "openTimeInMillis": 1767796200000,
  "sizeInMillis": 60000,
  "volume": "8102"
}
```

Candles are sorted from oldest to newest, and all times are in UTC. There are gaps when a market is closed or no trades took place.

The format matches the `Candle` type in [`@typedtrader/exchange`](https://www.npmjs.com/package/@typedtrader/exchange), so you can pass the data straight to the backtester in [`trading-strategies`](https://www.npmjs.com/package/trading-strategies).

## License

This project is MIT licensed.
