# [![Typed Trader — Your strategies, your brokers.](./docs/assets/typed-trader.webp)](https://typedtrader.com/)

<p align="center">
  <strong>An open-source TypeScript trading ecosystem</strong>
</p>

<p align="center">
  <a href="https://typedtrader.com/backtest/"><strong>Try the backtester →</strong></a> ·
  <a href="#packages">Packages</a> ·
  <a href="https://typedtrader.com/">Docs</a>
</p>

**Build, backtest, and share trading strategies that others can run with their own brokers.** Typed Trader keeps your trading rules separate from the services that supply prices and execute orders.

Your bot can stream prices from **Alpaca**, place orders through **Trading 212**, and notify you on **Telegram** when an order fills. Another developer can fork your strategy, change the exit rules, and run it on **Interactive Brokers**.

## What you can build

- **Live charts and alerts.** [`trading-signals`](https://www.npmjs.com/package/trading-signals) gives you [120+ streaming indicators](./packages/trading-signals#supported-technical-indicators) with zero runtime dependencies. Update the current candle as prices change without recalculating the entire history.
- **Strategies that combine signals.** Check a five-minute trend against one-minute momentum, or [combine four indicators](./packages/trading-strategies/src/strategy-multi-indicator-confluence/multiIndicatorConfluence.ts) in one entry rule. The engine builds candles for each timeframe and can initialize indicators with historical prices.
- **Custom trading rules.** Pull data from your own API in an [async TypeScript strategy](./packages/trading-strategies#what-a-strategy-can-use). Add stop-loss and take-profit rules, or attach a [trailing stop](./packages/trading-strategies/src/strategy-trailing-stop/trailingStop.ts) to a position you opened manually.
- **Portfolio automation.** Run several strategies on one account or have one strategy manage many instruments. The [Momentum Portfolio](./packages/trading-strategies/src/strategy-momentum-portfolio/MomentumPortfolio.ts) ranks S&P 500 stocks, plans a monthly rebalance, and previews the orders by default.
- **A bot you can control from your phone.** Start and stop strategies, set price alerts, and schedule [market reports](./packages/trading-strategies#reports) through [Telegram](./packages/messaging#commands). Prefer the terminal? Pipe [broker data](./packages/exchange-cli) straight into the [indicator CLI](./packages/trading-signals-cli).

## Try a strategy in your browser

[Open the visual backtester](https://typedtrader.com/backtest/), choose **SMA Crossover** with **Sideways (PG)**, and click **Run Backtest** to reproduce the chart below. Upload your own price history, tune the strategy, and compare trades, fees, and returns with buying and holding. Everything runs in your browser without a broker account.

<p>
  <a href="https://typedtrader.com/backtest/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/backtest-dark.webp">
      <img alt="SMA Crossover on Procter &amp; Gamble prices. Green triangles mark simulated buys and red triangles mark sells." src="./docs/assets/backtest-light.webp">
    </picture>
  </a>
</p>

The [backtester](./packages/trading-strategies/src/backtest/BacktestExecutor.ts) and live bot use the same [account runtime](./packages/trading-strategies/src/account/AccountRuntime.ts). It tracks positions, sizes orders, and processes fills. You can take a strategy from historical prices to paper trading and live execution without rewriting its rules.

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

<details>
<summary><strong>Try your first signal in TypeScript</strong></summary>

Run `npm install trading-signals`. Save this as `signal.mts` and run `node signal.mts` with Node.js 26.

```ts
import {DMA} from 'trading-signals';

const dma = new DMA(2, 3);
dma.updates([104, 103, 102, 101]);
dma.add(106);
console.log(dma.getSignal());
```

The two-price average crosses above the three-price average. The [dual moving average](https://typedtrader.com/indicators/trend/dma/) reports `BULLISH` with `hasChanged` set to `true`. Replace `106` with `100` and the signal stays `BEARISH`.

</details>

## Supported brokers

[All three connectors](./packages/exchange#supported-brokers) support paper and live trading through a common TypeScript API. Use it to read balances, estimate fees, place market and limit orders, and follow fills.

| Broker | What you need |
| :-- | :-- |
| [Alpaca](./packages/exchange/src/broker/alpaca) | API key and secret. The connector includes a market data feed. |
| [Trading 212](./packages/exchange/src/broker/trading212) | API key and secret, plus a separate market data feed. |
| [Interactive Brokers](./packages/exchange/src/broker/ibkr) | Build the connector from source. Use a local Client Portal Gateway and a separate paper login. |

## Extend Typed Trader

- **Add an indicator.** Follow the [simple moving average implementation and tests](./packages/trading-signals/src/trend/SMA).
- **Share a strategy.** Use [`defineStrategy`](./packages/trading-strategies#how-a-strategy-works) to export your rules with typed settings. The [SMA Crossover strategy](./packages/trading-strategies/src/strategy-sma-crossover/smaCrossover.ts) lets anyone configure the period and timeframe of each average.
- **Connect a broker or data feed.** Follow the [broker integration guide](./packages/exchange/BROKER_TEMPLATE.md) or implement a [market data source](./packages/exchange/src/broker/MarketDataSource.ts) that existing connectors can use.

<details>
<summary><strong>Develop locally</strong></summary>

Clone the repository and use the Node.js version in [`.nvmrc`](./.nvmrc). Run `npm ci` at the repository root to install dependencies, then `npm test` to build and test the packages.

- Preview the built site with `npm run preview -w trading-signals-docs`.
- Start the docs development server with `npm run start:docs`.
- Follow the [Telegram setup guide](./packages/messaging#telegram), then run `npm run start:bot`.

</details>

<p align="center">
  <a href="https://typedtrader.com/"><img src="./docs/assets/typed-trader-logo.webp" width="56" alt="Typed Trader"></a>
</p>
