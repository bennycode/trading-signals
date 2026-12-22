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

Use [`trading-strategies`](./packages/trading-strategies) to turn the moving average above into a simple strategy. Buy one share when the closing price is below the SMA. Once you hold the share, sell it when the price closes above the SMA.

```bash
npm install trading-signals trading-strategies zod
```

```ts
import {SMA} from 'trading-signals';
import {defineStrategy, every, MarketType} from 'trading-strategies';
import {z} from 'zod';

const settings = z.object({period: z.int().min(2).default(3)});

export const BuyTheDip = defineStrategy(settings)({
  name: 'buy-the-dip',
  markets: [MarketType.RANGING],
  indicators: {sma: every('1m', ({period}) => new SMA(period))},
  long: {
    open: {when: ({close, sma}) => close < sma, quantity: 1, because: 'Close below SMA'},
    close: {when: ({close, sma}) => close > sma, quantity: 1, because: 'Close above SMA'},
  },
});
```

### Where do the stock prices come from?

For paper or live trading, register the strategy and a trading pair such as `AMD/USD` with [`AccountRuntime.addOnCandles`](./packages/trading-strategies/src/account/AccountRuntime.ts). The runtime calls `watchCandles` on the broker to subscribe to one-minute candles. Each time a candle closes, `every('1m', …)` feeds its closing price into the SMA. The rules receive both `close` and `sma`. In a backtest, historical candles supply the same inputs.

### What does a strategy return?

Each `when` function returns a boolean. `defineStrategy` uses those conditions to implement `processCandle(candle, state)`, which returns a `Promise<OrderAdvice | void>`.

- To **buy or sell**, the strategy returns an [`OrderAdvice`](./packages/trading-strategies/README.md#strategy-signals) with the side, order type, and amount. The engine handles order placement.
- To **wait**, it returns nothing and leaves existing orders alone. This happens while the SMA needs more prices or when no rule matches.

With the prices from section 1, the strategy waits for the first two candles. The third closes at 98, below the SMA of about 99.33, so the strategy requests a market buy for one share.

## 3. Backtesting and optimization

To run the examples without broker credentials, clone this repository and run `npm install` at the root. Copy the strategy from section 2 and the two TypeScript snippets below into a single `demo.ts` file there. Run it with `npx tsx demo.ts`.

### Backtest the strategy

[`BacktestExecutor`](./packages/trading-strategies/README.md#same-strategy-backtest-or-live) runs a strategy on the historical candles you supply and reports its trades and performance.

In this example, we replay the first 1,000 one-minute candles from the AMD dataset and start with $10,000 in simulated cash and no shares. The mock broker fills market orders at the next candle's opening price.

```ts
import {AlpacaBroker, AlpacaBrokerMock, TradingPair} from '@typedtrader/exchange';
import Big from 'big.js';
import {BacktestExecutor} from 'trading-strategies';
import history from './packages/trading-strategies/src/backtest/candles/AMD_USD_2026_Q1_3_months.json' with {type: 'json'};

const candles = history.slice(0, 1000);
const tradingPair = new TradingPair('AMD', 'USD');

function createBroker() {
  return new AlpacaBrokerMock({
    balances: new Map([['USD', {available: new Big(10_000), hold: new Big(0)}]]),
    feeRates: AlpacaBroker.DEFAULT_STOCK_FEE_RATES,
    tradingRules: AlpacaBroker.DEFAULT_FRACTIONAL_TRADING_RULES,
  });
}

const result = await new BacktestExecutor({
  broker: createBroker(),
  candles,
  strategy: new BuyTheDip({period: 3}),
  tradingPair,
}).execute();

console.log('Trades', result.trades.length);
console.log('Return (%)', result.performance.returnPercentage.toFixed(2));
console.log('Max drawdown (%)', result.performance.maxDrawdownPercentage.toFixed(2));
```

### Optimize the SMA period

[`optimizeStrategy`](./packages/trading-strategies/README.md#parameter-search) tests combinations of strategy settings on training data and ranks them using the metric you choose. It then evaluates the top candidates on separate validation data.

In this example, we compare four SMA periods (3, 5, 10, and 20) by percentage return on the first 800 candles. We then test the top two on the remaining 200 candles. Each run starts with a fresh strategy and a new mock account.

```ts
import {optimizeStrategy} from 'trading-strategies';

const {validated} = await optimizeStrategy({
  strategy: BuyTheDip,
  search: {period: {values: [3, 5, 10, 20]}},
  fitness: 'returnPercentage',
  trainingShare: 0.8,
  topCandidates: 2,
  candles,
  createBroker,
  tradingPair,
});

for (const {config, training, validation} of validated) {
  console.log('Period', config.period, 'Training (%)', training.fitness, 'Validation (%)', validation.fitness);
}
```

On this sample, the five-period SMA ranks first with a return of 0.0031% in training. It loses 0.01565% on the validation candles. Keeping those 200 candles out of the search lets you see how the winning settings perform on new data.

## 4. Broker connectivity

[`@typedtrader/exchange`](./packages/exchange) defines a common [`Broker` interface](./packages/exchange/src/broker/Broker.ts) for checking balances, placing and cancelling orders, and tracking fills. We provide **three ready-to-use implementations** so you can switch brokers without rewriting your strategy.

| Broker | Implementation | Client factory | Market data | Order updates |
| --- | --- | --- | --- | --- |
| [Alpaca](./packages/exchange/src/broker/alpaca) | `AlpacaBroker` | `getAlpacaClient()` | Historical and streaming candles | WebSocket |
| [Trading 212](./packages/exchange/src/broker/trading212) | `Trading212Broker` | `getTrading212Client()` | Separate data source, such as Alpaca | Polling |
| [Interactive Brokers](./packages/exchange/src/broker/ibkr) | `IbkrBroker` | `getIbkrClient()` | Historical candles and polled updates | Polling |

To [add your own broker](./packages/exchange/README.md#bring-your-own-broker), extend the abstract `Broker` class.

### Mix and match brokers and market data

The [`CandleFeed` interface](./packages/exchange/src/broker/MarketDataSource.ts) defines how to fetch historical candles and subscribe to new ones. You can choose a price feed independently of the broker that executes your orders. Pass a `MarketDataSource` to the broker's `marketData` option, or extend `MarketDataSource` to add your own provider.

For example, you can use [Alpaca's free IEX feed](https://docs.alpaca.markets/us/docs/about-market-data-api) for US stock prices while Trading 212 handles balances and orders. Set both accounts' paper API credentials in your environment. This example reads the latest completed one-minute candle for AMD.

```ts
import {AlpacaMarketData, getTrading212Client, TradingPair} from '@typedtrader/exchange';

const marketData = new AlpacaMarketData({
  apiKey: process.env.ALPACA_PAPER_API_KEY!,
  apiSecret: process.env.ALPACA_PAPER_API_SECRET!,
  usePaperTrading: true,
});

const broker = getTrading212Client({
  apiKey: process.env.TRADING212_PAPER_API_KEY!,
  apiSecret: process.env.TRADING212_PAPER_API_SECRET!,
  usePaperTrading: true,
  marketData,
});

const candle = await broker.getLatestCandle(new TradingPair('AMD', 'USD'), 60_000);
console.log(candle.close);
```

## 5. Telegram-controlled trading bot

[`@typedtrader/messaging`](./packages/messaging) turns Telegram into a **remote control for your trading bot**. The bot uses [long polling](https://grammy.dev/guide/deployment-types) to fetch messages from Telegram, so you can run it without exposing a public website or webhook. It only accepts commands in private chats from the user IDs listed in `TELEGRAM_OWNER_IDS`.

Send `/help` to your bot to discover the available commands.

## 6. Developer tools

- [`trading-signals-cli`](./packages/trading-signals-cli) reads prices or candles from a file or standard input and prints indicator results as JSON.
- [`@typedtrader/exchange-cli`](./packages/exchange-cli) lets you query a broker, stream candles, and manage orders from the terminal.
- [`@typedtrader/candles`](./packages/candles) provides historical and synthetic datasets for testing rising, falling, and sideways markets.
- [`trading-signals-docs`](./packages/trading-signals-docs) powers the [interactive indicator demos](https://typedtrader.com/).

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
