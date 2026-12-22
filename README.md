# Trading Signals Monorepo

**A complete TypeScript toolkit for building, testing, and operating automated trading bots.** You can use individual libraries or combine them into a full trading system.

## 1. Technical analysis

[`trading-signals`](./packages/trading-signals) provides [over 120 technical indicators](./packages/trading-signals/README.md#supported-technical-indicators) with zero runtime dependencies. [Hundreds of projects](https://github.com/bennycode/trading-signals/network/dependents) use the library.

- **Trend** — Simple Moving Average (SMA), Exponential Moving Average (EMA), SuperTrend
- **Momentum** — RSI, MACD, Stochastic RSI
- **Volatility** — Bollinger Bands, Average True Range (ATR)
- **Volume** — Chaikin Money Flow, Relative Volume, Volume Weighted Moving Average

Install [`trading-signals`](https://www.npmjs.com/package/trading-signals) and calculate the simple moving average of the last three closing prices.

```bash
npm install trading-signals
```

```ts
import {SMA} from 'trading-signals';

const sma = new SMA(3);

sma.updates([99, 101, 98, 100, 102]);
console.log(sma.getResult()); // 100

sma.add(104);
console.log(sma.getResult()); // 102
```

Calling `sma.add(104)` moves the window from `[98, 100, 102]` to `[100, 102, 104]`. If the current candle is still forming, `sma.replace(105)` revises its price without advancing the window.

## 2. Trading strategies

[`trading-strategies`](./packages/trading-strategies) combines indicators into rules that decide when to **buy, sell, or wait**. Use the built-in `SmaCrossover` strategy to compare the three-period SMA above with a five-period SMA, both on one-minute candles.

```bash
npm install trading-strategies
```

```ts
import {SmaCrossover} from 'trading-strategies';

export const strategy = new SmaCrossover({
  fastPeriod: 3,
  fastTimeframe: '1m',
  slowPeriod: 5,
  slowTimeframe: '1m',
});
```

The strategy signals a buy when the fast average crosses above the slow one. It signals a sell when the fast average falls back to or below the slow one. Here's what happens with the same six prices and one more candle closing at 91.

| Minute | Closing price | Fast SMA (3) | Slow SMA (5) | Signal |
| -----: | ------------: | -----------: | -----------: | ------ |
|      5 |           102 |          100 |          100 | Wait   |
|      6 |           104 |          102 |          101 | Buy    |
|      7 |            91 |           99 |           99 | Sell   |

Creating the strategy only configures its rules. The trading engine handles orders when you run it. Other built-in strategies cover mean reversion, momentum investing, and trailing stops. You can also [write your own rules](./packages/trading-strategies/README.md#how-a-strategy-works) with stop-loss and take-profit conditions.

## 3. Backtesting and optimization

Try **SMA Crossover** in the [visual backtester](https://typedtrader.com/backtest/). Pick a dataset, adjust the two periods, and see where the strategy would have bought and sold. Each run compares the result with buying and holding the same asset.

For automated tests, use [`BacktestExecutor`](./packages/trading-strategies/README.md#same-strategy-backtest-or-live) to replay historical candles and inspect trades, fees, returns, and maximum drawdown. [`optimizeStrategy`](./packages/trading-strategies/README.md#parameter-search) ranks settings on the first part of the price history and tests the leading candidates on the remaining data.

## 4. Broker connectivity

[`@typedtrader/exchange`](./packages/exchange) gives you one API to check balances, place and cancel orders, and track fills in paper or live trading.

| Broker                                                     | Market data                           | Order updates |
| ---------------------------------------------------------- | ------------------------------------- | ------------- |
| [Alpaca](./packages/exchange/src/broker/alpaca)            | Historical and streaming candles      | WebSocket     |
| [Trading 212](./packages/exchange/src/broker/trading212)   | Separate data source, such as Alpaca  | Polling       |
| [Interactive Brokers](./packages/exchange/src/broker/ibkr) | Historical candles and polled updates | Polling       |

## 5. Telegram-controlled trading bot

[`@typedtrader/messaging`](./packages/messaging) lets you manage your bot from Telegram. Connect a broker account, start a strategy, and schedule reports from the same chat.

| Command           | What it does                                  |
| ----------------- | --------------------------------------------- |
| `/accountAdd`     | Connect a paper or live account               |
| `/watchAdd`       | Set a price alert                             |
| `/strategyAdd`    | Start a strategy on an account                |
| `/strategyList`   | See which strategies are running              |
| `/strategyRemove` | Stop and remove a strategy                    |
| `/reportAdd`      | Schedule a report, such as an S&P 500 heatmap |

## 6. Developer tools

- [`trading-signals-cli`](./packages/trading-signals-cli) reads prices or candles from a file or standard input and prints indicator results as JSON.
- [`@typedtrader/exchange-cli`](./packages/exchange-cli) lets you query a broker, stream candles, and manage orders from the terminal.
- [`@typedtrader/candles`](./packages/candles) provides historical and synthetic datasets for testing rising, falling, and sideways markets.
- [`trading-signals-docs`](./packages/trading-signals-docs) powers the [interactive indicator demos and backtester](https://typedtrader.com/).

With the indicator CLI installed, you can reproduce the first example in your terminal.

```bash
echo '[99, 101, 98, 100, 102, 104]' | trading-signals-cli sma 3
```

## How it fits together

The same strategy runs against a simulated broker during a backtest and a connected broker during paper or live trading.

```mermaid
flowchart TD
    prices[Market data] --> indicators[Technical indicators]
    indicators --> strategy[Trading strategy]
    strategy --> backtest[Backtest]
    strategy --> account[Paper or live account]
    backtest --> results[Trades and performance]
    account --> broker[Alpaca, Trading 212, or Interactive Brokers]
    telegram[Telegram] --> account
```

## Quickstart

To work on the monorepo locally, use the [Node.js version in `.nvmrc`](./.nvmrc) and run these commands from the repository root. [Lerna](https://lerna.js.org/) manages the independently versioned packages.

```bash
npm install
npm test
npm run start:docs
```

To run the bot, follow the [Telegram setup instructions](./packages/messaging/README.md#usage). Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_IDS`, and `TYPEDTRADER_DB_ENCRYPTION_KEY` before starting it.

```bash
npm run start:bot
```
