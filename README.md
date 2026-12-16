# [![Typed Trader — One strategy. Multiple brokers.](./docs/assets/typed-trader.webp)](https://typedtrader.com/)

<p align="center">
  <strong>An open-source TypeScript trading ecosystem</strong>
</p>

<p align="center">
  <a href="https://typedtrader.com/backtest/"><strong>Try the backtester →</strong></a> ·
  <a href="#packages">Packages</a> ·
  <a href="https://typedtrader.com/">Docs</a>
</p>

Start with [`trading-signals`](https://www.npmjs.com/package/trading-signals) and its [120+ technical indicators](./packages/trading-signals#supported-technical-indicators). Combine signals into a strategy, test it on historical prices, then run the same rules on **Alpaca**, **Trading 212**, or **Interactive Brokers**.

## Your first signal

Use a [dual moving average (DMA)](https://typedtrader.com/indicators/trend/dma/) to spot a change in direction. In this example, the fast average uses the last two closing prices and the slow average uses the last three.

```sh
npm install trading-signals
```

Save this as `signal.mts` and run `node signal.mts` with Node.js 26.

```ts
import {DMA} from 'trading-signals';

const dma = new DMA(2, 3);

dma.updates([104, 103, 102, 101]);
console.log(dma.getSignal().state);

dma.add(106);
console.log(dma.getSignal());
```

The first signal is `BEARISH`. At `106`, the fast average rises to **103.5**, crossing above the slow average of **103**. The signal flips to `BULLISH` and `hasChanged` becomes `true`.

Try replacing `106` with `100`. The signal stays bearish.

## Backtest a strategy

The built-in [SMA Crossover](./packages/trading-strategies/src/strategy-sma-crossover/smaCrossover.ts) strategy uses two simple moving averages. It buys when the fast average crosses above the slow one and sells when it drops back to or below it.

1. Open the [visual backtester](https://typedtrader.com/backtest/) and select **Sideways (PG)**.
2. Choose **SMA Crossover** and click **Run Backtest**.
3. Compare the simulated trades and fees with the **Buy & Hold Baseline**.

<p>
  <a href="https://typedtrader.com/backtest/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/backtest-dark.webp">
      <img alt="SMA Crossover on Procter &amp; Gamble prices. Green triangles mark simulated buys and red triangles mark sells." src="./docs/assets/backtest-light.webp">
    </picture>
  </a>
</p>

In **Configuration**, change `fastPeriod` from `5` to `10` and run it again. On this dataset, the trade count jumps from **15 to 28**. What happens to the fees?

<details>
<summary><strong>Run the same backtest in TypeScript</strong></summary>

The example uses historical prices and a simulated account with $10,000. It runs locally without broker credentials.

```sh
npm install trading-strategies @typedtrader/candles @typedtrader/exchange big.js
```

Save this as `backtest.mts` and run `node backtest.mts`.

```ts
import Big from 'big.js';
import {sidewaysPgCandles} from '@typedtrader/candles';
import {AlpacaBrokerMock, TradingPair} from '@typedtrader/exchange';
import {BacktestExecutor, SmaCrossover} from 'trading-strategies';

const broker = new AlpacaBrokerMock({
  balances: new Map([['USD', {available: new Big(10_000), hold: new Big(0)}]]),
});

const result = await new BacktestExecutor({
  broker,
  candles: sidewaysPgCandles,
  strategy: new SmaCrossover({
    fastPeriod: 5,
    fastTimeframe: '1m',
    slowPeriod: 10,
    slowTimeframe: '2m',
  }),
  tradingPair: new TradingPair('PG', 'USD'),
}).execute();

console.log(result.trades.length); // 15
```

If you also type-check with `tsc`, install `@types/node` as a development dependency and include `node` in your TypeScript `types` setting.

</details>

## Packages

Use each library on its own or [combine them into a trading bot](https://typedtrader.com/#the-building-blocks). The Telegram bot and docs site run from this repository.

| Package                                                   | Responsibility                                 |
| :-------------------------------------------------------- | :--------------------------------------------- |
| [`trading-signals`](./packages/trading-signals)           | Streaming technical indicators                 |
| [`trading-strategies`](./packages/trading-strategies)     | Strategy rules, backtesting, and execution     |
| [`@typedtrader/exchange`](./packages/exchange)            | A common broker API for market data and orders |
| [`@typedtrader/candles`](./packages/candles)              | Historical and synthetic price data            |
| [`@typedtrader/messaging`](./packages/messaging)          | Bot controls and alerts via Telegram           |
| [`trading-signals-cli`](./packages/trading-signals-cli)   | Indicator calculations in the terminal         |
| [`@typedtrader/exchange-cli`](./packages/exchange-cli)    | Broker access from the terminal                |
| [`trading-signals-docs`](./packages/trading-signals-docs) | Interactive demos and visual backtesting       |

## Supported brokers

Your strategy decides when to trade. The broker connector handles the order. [All three connectors support paper trading](./packages/exchange#supported-brokers), so you can test the integration with simulated funds.

| Broker | What you need |
| :-- | :-- |
| [Alpaca](./packages/exchange/src/broker/alpaca) | API key and secret. The connector includes a market data feed. |
| [Trading 212](./packages/exchange/src/broker/trading212) | API key and secret, plus a separate market data feed. |
| [Interactive Brokers](./packages/exchange/src/broker/ibkr) | Build the connector from source. Use a local Client Portal Gateway and a separate paper login. |

## Extend Typed Trader

- **Add an indicator.** Follow the [simple moving average implementation and tests](./packages/trading-signals/src/trend/SMA).
- **Write a strategy.** Use [`defineStrategy`](./packages/trading-strategies#how-a-strategy-works) to describe when to open and close a position.
- **Connect a broker or data feed.** Follow the [broker integration guide](./packages/exchange/BROKER_TEMPLATE.md) or implement a [market data source](./packages/exchange/src/broker/MarketDataSource.ts).

<details>
<summary><strong>Develop locally</strong></summary>

Clone the repository and use the Node.js version in [`.nvmrc`](./.nvmrc). From the repository root, install the dependencies and run the test suite.

```sh
npm ci
npm test
```

- Preview the site built by `npm test` with `npm run preview -w trading-signals-docs`.
- Start the docs development server with `npm run start:docs`.
- Follow the [Telegram setup guide](./packages/messaging#telegram), then run `npm run start:bot`.

</details>

<p align="center">
  <a href="https://typedtrader.com/"><img src="./docs/assets/typed-trader-logo.webp" width="56" alt="Typed Trader"></a>
</p>
