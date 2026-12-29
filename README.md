# Trading Signals Monorepo

**A complete TypeScript toolkit for building, testing, and operating automated trading bots.** You can use individual libraries or combine them into a full trading system.

<img src="./.github/images/ecosystem.svg" alt="Puzzle pieces in four layers. Trading core: technical indicators and trading strategies. Market access: market data and broker connectivity. Developer tools: backtesting and optimization. Ready-to-use apps: CLI tools and Telegram bot." width="100%">

## Trading core

Analyze prices and decide when to buy or sell.

### 1. Technical indicators

[`trading-signals`][trading-signals] provides **over 120 technical indicators** with zero runtime dependencies. [Hundreds of projects](https://github.com/bennycode/trading-signals/network/dependents) use the library.

- **Trend** — Shows whether prices are generally rising, falling, or moving sideways.
- **Momentum** — Measures how quickly prices are changing and whether a move is gaining or losing strength.
- **Volatility** — Measures how much prices fluctuate, regardless of direction.
- **Volume** — Uses the amount traded to show how much activity is behind a price move.

Install [`trading-signals`][trading-signals] and calculate the simple moving average (SMA) of the last three closing prices:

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

Calling `sma.add(104)` moves the window from `[98, 100, 102]` to `[100, 102, 104]`.

### 2. Trading strategies

Use [`trading-strategies`](https://www.npmjs.com/package/trading-strategies) to turn trading signals into buy and sell rules.

**Example:**

The strategy below runs each time a one-minute candle closes. It compares the closing price with the SMA of the last three closes, including the current one:

- **Buy:** If you hold no shares and the close is below the SMA, it places a market order for one share.
- **Sell:** If you hold the share and the close is above the SMA, it places a market order to sell it.

In all other cases, it does nothing. After selling, it can buy again on a later candle.

```bash
npm install trading-strategies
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

## Market access

Get prices and place orders.

### 3. Market data

[`@typedtrader/candles`](https://www.npmjs.com/package/@typedtrader/candles) provides historical and synthetic datasets for testing rising, falling, and sideways markets.

```bash
npm install @typedtrader/candles
```

```ts
import {getDataset} from '@typedtrader/candles';

const dataset = getDataset('uptrend');
console.log(dataset?.candles.length);
```

It also includes one-minute candles for AMD (`amd-2026-q1-1m.json`), INTC (`intc-2026-q1-1m.json`), and BTC (`btc-2021-1m.json`), which you can import from `@typedtrader/candles/json/`.

For live prices, connect a [market data source](#mix-and-match-brokers-and-market-data) such as Alpaca.

### 4. Broker connectivity

[`@typedtrader/exchange`](https://www.npmjs.com/package/@typedtrader/exchange) defines a common `Broker` interface for checking balances, placing and cancelling orders, and tracking fills. We provide **three ready-to-use implementations** so you can switch brokers without rewriting your strategy.

| Broker | Implementation | Client factory | Market data | Order updates |
| --- | --- | --- | --- | --- |
| Alpaca | `AlpacaBroker` | `getAlpacaClient()` | Historical and streaming candles | WebSocket |
| Trading 212 | `Trading212Broker` | `getTrading212Client()` | Separate data source, such as Alpaca | Polling |
| Interactive Brokers | `IbkrBroker` | `getIbkrClient()` | Historical candles and polled updates | Polling |

To add your own broker, extend the abstract `Broker` class.

#### Mix and match brokers and market data

The `CandleFeed` interface defines how to fetch historical candles and subscribe to new ones. You can choose a price feed independently of the broker that executes your orders. Pass a `MarketDataSource` to the broker's `marketData` option, or extend `MarketDataSource` to add your own provider.

For example, you can use [Alpaca's free IEX feed](https://docs.alpaca.markets/us/docs/about-market-data-api) for US stock prices while Trading 212 handles balances and orders. Set both accounts' [paper API credentials](#credentials) in your environment. This example reads the latest completed one-minute candle for AMD.

```ts
import {AlpacaMarketData, ensureEnv, getTrading212Client, TradingPair} from '@typedtrader/exchange';

const marketData = new AlpacaMarketData({
  apiKey: ensureEnv('ALPACA_PAPER_API_KEY'),
  apiSecret: ensureEnv('ALPACA_PAPER_API_SECRET'),
  usePaperTrading: true,
});

const broker = getTrading212Client({
  apiKey: ensureEnv('TRADING212_PAPER_API_KEY'),
  apiSecret: ensureEnv('TRADING212_PAPER_API_SECRET'),
  usePaperTrading: true,
  marketData,
});

const candle = await broker.getLatestCandle(new TradingPair('AMD', 'USD'), 60_000);
console.log(candle.close);
```

## Developer tools

Test and tune your ideas before you trade them.

### 5. Backtesting

`BacktestExecutor` runs a strategy on the historical candles you supply and reports its trades and performance.

In this example, we replay the first 1,000 one-minute candles from the AMD dataset and start with $10,000 in simulated cash and no shares. The mock broker fills market orders at the next candle's opening price.

To run it without broker credentials, clone this repository and run `npm install` at the root. Copy the `BuyTheDip` strategy and the snippet below into a `demo.ts` file there. Run it with `npx tsx demo.ts`.

```ts
import {AlpacaBroker, AlpacaBrokerMock, TradingPair} from '@typedtrader/exchange';
import Big from 'big.js';
import {BacktestExecutor} from 'trading-strategies';
import history from '@typedtrader/candles/json/amd-2026-q1-1m.json' with {type: 'json'};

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

### 6. Optimization

`optimizeStrategy` tests combinations of strategy settings on training data and ranks them using the metric you choose. It then evaluates the top candidates on separate validation data.

In this example, we compare four SMA periods (3, 5, 10, and 20) by percentage return on the first 800 candles. We then test the top two on the remaining 200 candles. Each run starts with a fresh strategy and a new mock account. To try it, add this snippet to the end of `demo.ts`.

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

## Ready-to-use apps

Use the toolkit from your terminal or phone.

### 7. CLI tools

Both command-line tools print JSON by default.

- `trading-signals-cli` calculates indicators from prices or candles in a file or standard input.
- `@typedtrader/exchange-cli` lets you query a broker, stream candles, and manage orders.

To reproduce the SMA example in your terminal, clone this repository, run `npm install` at the root, and then run:

```bash
echo '[99, 101, 98, 100, 102, 104]' | npm run --silent cli --workspace trading-signals-cli -- sma 3
```

### 8. Telegram bot

`@typedtrader/messaging` turns Telegram into a **remote control for your trading bot**. The bot uses [long polling](https://grammy.dev/guide/deployment-types) to fetch messages from Telegram, so you can run it without exposing a public website or webhook. It only accepts commands in private chats from the user IDs listed in `TELEGRAM_OWNER_IDS`.

Send `/help` to your bot to discover the available commands.

## Documentation

[typedtrader.com](https://typedtrader.com/) hosts interactive indicator demos and a [visual backtester](https://typedtrader.com/backtest/) that runs in your browser. The site is built from `trading-signals-docs`.

## Quickstart

This project uses [nvm](https://github.com/nvm-sh/nvm) to manage Node.js versions. [Lerna](https://lerna.js.org/) manages the independently versioned packages.

Run these commands from the repository root.

```bash
npm install
npm test
npm run start:docs
```

## Credentials

You can calculate indicators and run the backtest above without credentials. To connect a broker or start the Telegram bot, supply only the values you need.

### Use a local `.env` file

Create `.env` in the repository root. Git ignores this file. For example, to run the bot, replace these placeholders with your bot token, numeric Telegram user ID, and a private encryption key.

```dotenv
TELEGRAM_BOT_TOKEN=your-bot-token
TELEGRAM_OWNER_IDS=123456789
TYPEDTRADER_DB_ENCRYPTION_KEY=your-long-random-secret
```

Keep the encryption key safe across restarts. The bot needs the same key to read stored broker credentials.

```bash
npm run start:bot
```

The bot reads `.env` at startup. Values already set in the environment take precedence.

For the [broker example](#mix-and-match-brokers-and-market-data), put the four paper API variables from the example in `.env`. If you saved the code as `prices.ts`, run `npx tsx --env-file=.env prices.ts` from the repository root.

### Use 1Password CLI with a service account

For an unattended bot, [1Password CLI](https://developer.1password.com/docs/service-accounts/use-with-1password-cli/) can load secrets at startup. The values stay out of your project's files.

1. Store the bot token and database encryption key in a dedicated vault. [Create a 1Password Service Account](https://developer.1password.com/docs/service-accounts/get-started/) with read-only access to that vault.
2. Set `OP_SERVICE_ACCOUNT_TOKEN` through your deployment's secret manager. Keep the token out of Git, logs, and shell history. Set `TELEGRAM_OWNER_IDS` in the environment or your local `.env`.
3. Create `.env.op.local` in the repository root. Copy the [secret references](https://developer.1password.com/docs/cli/secret-reference-syntax/) for your two fields into it. In this example, the vault is called `trading-signals` and each item has a field named `credential`.

```dotenv
TELEGRAM_BOT_TOKEN=op://trading-signals/TELEGRAM_BOT_TOKEN/credential
TYPEDTRADER_DB_ENCRYPTION_KEY=op://trading-signals/TYPEDTRADER_DB_ENCRYPTION_KEY/credential
```

[`op run`](https://developer.1password.com/docs/cli/reference/commands/run/) resolves those references and passes the values to the bot through its environment.

```bash
op run --env-file=.env.op.local -- npm run start:bot
```

If your service account can read every reference in the repository's `.env.op`, `npm run start:bot:op` runs the same command with that file. It includes paper and live broker credentials. The two-entry file above lets you limit the bot's access to the secrets it needs.

[trading-signals]: https://www.npmjs.com/package/trading-signals
