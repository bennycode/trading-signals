# Trading Signals Monorepo

**A trading ecosystem in TypeScript, built as pieces that plug together.**

This monorepo is home to the popular [`trading-signals`](https://www.npmjs.com/package/trading-signals) library (trusted by [hundreds of projects](https://github.com/bennycode/trading-signals/network/dependents) worldwide) and everything around it that turns an indicator reading into a bot that actually places orders.

Nothing here is a framework you have to buy into. Every package is a 🧩 piece with one job and a typed edge where the next piece clicks in. Take the one you need, or snap the whole thing together and command your bot from your phone.

## The pieces

| 🧩 Package | What it does |
| --- | --- |
| [`trading-signals`](./packages/trading-signals) | **Signals.** Technical indicators (SMA, EMA, RSI, MACD, Bollinger Bands, and many more), streaming-first, with replace mode for live charts. |
| [`trading-strategies`](./packages/trading-strategies) | **Strategies.** Turns indicator readings into buy and sell decisions, and runs them on a broker account. |
| [`@typedtrader/exchange`](./packages/exchange) | **Execution.** One typed `Broker` interface over Alpaca, Trading 212 and Interactive Brokers, with market data as a separate piece so any source pairs with any broker. |
| [`@typedtrader/messaging`](./packages/messaging) | **Remote control.** Puts the bot in a Telegram chat: accounts, strategies, price watches and scheduled reports, with credentials encrypted at rest. |
| [`@typedtrader/candles`](./packages/candles) | **Test data.** Labeled market-condition datasets (uptrend, downtrend, sideways, real sell-offs and rallies) to try an idea on. Dependency-free. |
| [`trading-signals-cli`](./packages/trading-signals-cli) | **Indicators from the terminal.** Pipe candles or prices in, get the reading as JSON, without writing a script. |
| [`@typedtrader/exchange-cli`](./packages/exchange-cli) | **Brokers from the terminal.** Balances, instrument search, orders, and candles or fills as NDJSON. |
| [`trading-signals-docs`](./packages/trading-signals-docs) | **Docs and backtester.** The [documentation site](https://typedtrader.com/) and the [visual strategy backtester](https://typedtrader.com/backtest/). |

The sections below snap them together from the bottom up: a signal, a strategy made of it, a broker to execute it, a data source to feed it, and a way to steer it.

---

## 1. Start with a signal

The indicators have no dependencies of their own. Add the candle datasets to have something to run them on:

```sh
npm install trading-signals @typedtrader/candles
```

A dual moving average crossover is the classic first strategy: when the fast average crosses above the slow one, momentum turned up, so buy. When it crosses back below, sell. Here it is on a real dataset from [`@typedtrader/candles`](./packages/candles), which ships labeled market conditions to try ideas on:

```typescript
import {uptrendStxCandles} from '@typedtrader/candles';
import {SMA} from 'trading-signals';

const fast = new SMA(10);
const slow = new SMA(20);
let fastWasAbove: boolean | null = null;

for (const candle of uptrendStxCandles) {
  const close = Number(candle.close);
  fast.add(close);
  slow.add(close);

  const fastValue = fast.getResult();
  const slowValue = slow.getResult();
  if (fastValue === null || slowValue === null) {
    continue; // Not enough candles yet to compare both averages.
  }

  const fastIsAbove = fastValue > slowValue;
  if (fastWasAbove !== null && fastIsAbove !== fastWasAbove) {
    console.log(`${candle.openTimeInISO.slice(0, 10)} ${fastIsAbove ? 'BUY' : 'SELL'} at ${close}`);
  }
  fastWasAbove = fastIsAbove;
}
```

```
2026-02-23 SELL at 407.47
2026-03-20 BUY at 410.85
```

That dataset is an uptrend with a shakeout in the middle, and the two averages tell you exactly that: they whipsawed you out in February and back in a month later. Reading your own signal against a known market condition is the whole point of keeping the datasets around.

Note the `null` checks. An indicator has no opinion until it has seen enough candles, and it says so rather than guessing. `getResultOrThrow()` is there for when an absent reading is a bug.

## 2. Make it a strategy

The loop above decides. A strategy also has to remember what it owns, size the order, survive a restart, and not buy twice. That is the next piece's job, so you write the rules and nothing else:

```sh
npm install trading-strategies
```

```typescript
import {SMA} from 'trading-signals';
import {defineStrategy, every, MarketType} from 'trading-strategies';
import {z} from 'zod';

export const MyCrossover = defineStrategy(
  z.object({
    fastPeriod: z.number().int().positive().default(10),
    slowPeriod: z.number().int().positive().default(20),
  })
)({
  indicators: {
    fast: every('1h', config => new SMA(config.fastPeriod)),
    slow: every('1h', config => new SMA(config.slowPeriod)),
  },
  long: {
    close: {
      because: () => 'fast SMA crossed below slow SMA',
      quantity: 'all',
      when: {becomes: ({fast, slow}) => fast <= slow},
    },
    open: {
      because: () => 'fast SMA crossed above slow SMA',
      spend: 'all',
      when: {becomes: ({fast, slow}) => fast > slow},
    },
  },
  markets: [MarketType.BULLISH, MarketType.BEARISH],
  name: '@example/my-crossover',
});
```

`when: {becomes: ...}` is what makes a rule fire at the crossing itself instead of on every candle the fast average spends on one side. The `zod` schema is not decoration: it is what lets a config arrive from a chat message or a CLI flag and still be trusted.

This exact strategy already ships as `SmaCrossover`, with each average on its own bar size, so an SMA10 on one-minute bars can cross an SMA20 on five-minute bars. The package also ships mean reversion, scalping, multi-indicator confluence, a momentum portfolio, and stop-loss and take-profit kill switches you can wrap around any of them.

## 3. Plug in a broker

A strategy decides; a broker executes. Snap the two together and the same rules that printed `BUY` now place orders:

```sh
npm install @typedtrader/exchange
```

```typescript
import {getAlpacaClient, TradingPair} from '@typedtrader/exchange';
import {
  AccountLedger,
  AccountRuntime,
  InMemoryOrderJournal,
  InMemoryOwnershipStore,
  OrderRouter,
  SmaCrossover,
} from 'trading-strategies';

function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

// Paper trading, so nothing below spends real money.
const broker = getAlpacaClient({
  apiKey: env('ALPACA_PAPER_API_KEY'),
  apiSecret: env('ALPACA_PAPER_API_SECRET'),
  usePaperTrading: true,
});

const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger});
const runtime = new AccountRuntime({candles: broker, ledger, market: broker, router});

const strategy = new SmaCrossover({
  fastPeriod: 10,
  fastTimeframe: '1h',
  slowPeriod: 20,
  slowTimeframe: '1h',
});

const stop = await runtime.addOnCandles(strategy, {
  id: 'sma-crossover-aapl',
  pair: new TradingPair('AAPL', 'USD'),
});

process.on('SIGINT', () => void stop({cancelOpenOrders: true}));
```

`addOnCandles` warms the indicators up from history first, then wakes the strategy on every closed candle of that instrument. The ledger keeps two strategies from fighting over the same position, and the journal records every order it placed. Both stores are interfaces: the in-memory ones above forget on exit, and the Telegram bot below backs them with SQLite so it picks up where it left off after a restart.

### Brokers

| Broker | Markets | Notes |
| --- | --- | --- |
| [Alpaca](https://alpaca.markets/) | US stocks, crypto | Serves its own candles and streams. Commission-free. Paper trading on the same credentials. |
| [Trading 212](https://www.trading212.com/) | EU and US stocks, ETFs | Needs an external market-data source: it publishes no historical bars and no stream. |
| [Interactive Brokers](https://www.interactivebrokers.com/) | Nearly everything | Reached through a local Client Portal Gateway. Logs in with a username and password, not API keys. |

### Bring your own broker

Extend the abstract `Broker` class and your integration works with `AccountRuntime` for live trading and `BacktestExecutor` for backtesting, with no extra wiring, because everything upstream only ever talks to the interface. [`BROKER_TEMPLATE.md`](./packages/exchange/BROKER_TEMPLATE.md) walks through the layering an integration is expected to follow.

Nothing stops you publishing it. The interface is the contract, so `my-broker-adapter` on npm is a first-class piece of this ecosystem without a line of it living in this repo.

## 4. Feed it market data

Execution and market data are deliberately separate pieces. A broker handles orders; a `MarketDataSource` handles candles. Some brokers serve both, and you can still override the feed when a broker has no bars for an instrument you care about:

| Source | Serves | Notes |
| --- | --- | --- |
| `AlpacaMarketData` | US stocks, crypto | Historical bars plus a WebSocket stream. The usual pick for a Trading 212 account. |
| `IbkrMarketData` | What your IBKR subscriptions cover | Delayed by ~15 minutes without a market-data subscription. |
| [`EODHDMarketData`](https://eodhd.com/) | Global exchanges | For instruments the US brokers do not list. |
| [`AlphaVantageMarketData`](https://www.alphavantage.co/) | Stocks, forex, crypto | Free tier available. |
| [`@typedtrader/candles`](./packages/candles) | Labeled historical datasets | Not a live source: fixed uptrend, downtrend and sideways candles for tests and examples. |

Pairing one with a broker is a single option (`env` is the helper from the previous section):

```typescript
import {AlpacaMarketData, getTrading212Client} from '@typedtrader/exchange';

const broker = getTrading212Client({
  apiKey: env('TRADING212_API_KEY'),
  apiSecret: env('TRADING212_API_SECRET'),
  marketData: new AlpacaMarketData({
    apiKey: env('ALPACA_PAPER_API_KEY'),
    apiSecret: env('ALPACA_PAPER_API_SECRET'),
    usePaperTrading: true,
  }),
  usePaperTrading: false,
});
```

Writing your own source is the same deal as writing your own broker: extend `MarketDataSource`, and every strategy in the ecosystem can run on your data.

## 5. Steer it from wherever you like

A running strategy is no good if you cannot see it or stop it. Pick your front-end.

### From a chat

[`@typedtrader/messaging`](./packages/messaging) puts your bot in a [Telegram](https://core.telegram.org/bots) chat. It holds the accounts, keeps the strategies running, and talks back when something fills:

```sh
npm run start:bot
```

```
/accountAdd                                  → add a broker account (credentials stored AES-256-GCM encrypted)
/strategyAdd @typedtrader/strategy-sma-crossover 1 AAPL,USD {"fastPeriod":10,"slowPeriod":20}
/strategyList                                → what is running, and on which account
/strategyState                               → what a strategy thinks it owns right now
/price AAPL                                  → a quote
/buyMarket AAPL,USD 100                      → place an order by hand
/watchAdd                                    → get a message when a price is reached
/reportAdd                                   → schedule a recurring S&P 500 momentum or heatmap report
```

The chat is where the bot reaches you as well as the other way round: a stop that fills at 3am arrives as a message, not as a line in a log you will read on Monday.

Telegram is just one implementation of the `MessagingPlatform` interface: start, stop, send a message, register a command. Discord, Slack, Matrix or a webhook of your own plug into the same socket and inherit every command above.

### From a terminal

Two CLIs, both printing JSON on stdout so they pipe into `jq`, into each other, or into a shell script:

```sh
# Read an indicator off real broker candles
exchange-cli candles AAPL --broker alpaca --count 50 | trading-signals-cli macd EMA:12 EMA:26 EMA:9

# Check an account, place an order, trail a stop behind it
exchange-cli balances --broker trading212
exchange-cli buy AAPL 1 --broker alpaca --limit 100 --dry-run
exchange-cli trail AAPL --broker alpaca

# Stream live candles as NDJSON
exchange-cli watch-candles AAPL --broker alpaca --take 3
```

### From a browser

Before any of it trades, try it on history at **[typedtrader.com/backtest](https://typedtrader.com/backtest/)**: pick a strategy, tune its parameters, and see the trade markers and P&L on an interactive chart. No install.

Locally, `BacktestExecutor` runs the same strategies over your own candle files, so a backtest and a live run execute identical code.

---

## Contributing

The monorepo is managed with [Lerna](https://lerna.js.org/), with each package versioned independently.

```bash
npm install
npm test            # type-check and run the test matrix across all packages
npm run lint        # oxlint, complexity, formatting
npm run start:docs  # the documentation site and backtester
npm run start:bot   # the Telegram bot (needs TELEGRAM_BOT_TOKEN)
```

Commit and PR titles follow [conventional commits](https://www.conventionalcommits.org/) and use the package's real name as the scope, for example `fix(trading-signals-docs):`. Adding an indicator has its own checklist in the [pull request template](./.github/PULL_REQUEST_TEMPLATE.md).
