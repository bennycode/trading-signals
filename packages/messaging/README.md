# @typedtrader/messaging

Messaging interface for controlling personal trading bots remotely via [Telegram](https://core.telegram.org/bots) (using [grammY](https://grammy.dev/)).

## Features

- **Multi-Platform:** Flexible `MessagingPlatform` interface for adding new platforms
- **Command Interface:** Execute trading bot commands via messaging
- **Real-Time Updates:** Get live candle data, time, and bot status
- **Owner Authentication:** Access control via Telegram user IDs
- **Remote Control:** Manage your trading bot from anywhere securely

## Usage

This package starts a chatbot based on environment variables. Control your trading bot by sending slash commands directly in the chat.

### Telegram

Set `TELEGRAM_BOT_TOKEN` to enable. Message the bot from Telegram. Create a bot token via [@BotFather](https://t.me/BotFather).

### Brokers

`/accountAdd` offers Alpaca, Trading212 and Interactive Brokers. The first two are an API key and secret, which is all a chat message can carry. The other two are not:

- **Trading212** serves no candles, so it borrows them from an Alpaca account you added first, in the same paper or live mode. Alpaca only knows US listings. Use `/marketDataAdd` to add a source for the rest, see [Adding a market data source](#adding-a-market-data-source).
- **Interactive Brokers** has no API keys at all. Its credential pair is a username and password, which the broker uses to start the Client Portal Gateway and log in — so the **host running this bot needs that gateway**, along with Java and the optional `playwright` dependency. Adding the account launches it and waits for your second factor, which takes minutes rather than seconds on first use. Paper and live are separate logins rather than a toggle, so picking Paper asks for the paper username IBKR issued (Client Portal → Settings → Account Configuration → Paper Trading Account) and refuses the account if the session turns out to be live. Expect to re-approve the second factor roughly daily, and note that an account without a market-data subscription returns candles about 15 minutes delayed.

You must also set `TELEGRAM_OWNER_IDS` to a comma-separated list of Telegram user IDs (e.g. `TELEGRAM_OWNER_IDS=111111,222222`). The bot is **fail-closed**: if no owner IDs are configured, it refuses to start instead of accepting messages from anyone. Look up your numeric user ID via [@userinfobot](https://t.me/userinfobot).

### Settings

| Variable | Description |
| --- | --- |
| `TYPEDTRADER_DB_DIRECTORY` | Where the bot keeps its database and logs. Defaults to `.database` in this package. |
| `TYPEDTRADER_LOG_DIRECTORY` | Moves the logs out of the database directory. |
| `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD`, `GMAIL_OWNER_ID` | With all three set, every filled stop of that owner is mailed from the address to itself. |

`GMAIL_OWNER_ID` names the owner with their platform, e.g. `telegram:111111`. `GMAIL_APP_PASSWORD` is a [Google app password](https://support.google.com/accounts/answer/185833), which needs 2-Step Verification.

### Commands

Command names are case-insensitive — `/reportAdd`, `/reportadd`, and `/REPORTADD` all work. The camelCase form is just for readability.

| Command             | Description                                              |
| ------------------- | -------------------------------------------------------- |
| `/help`             | List all available commands                              |
| `/accountAdd`       | Add a new trading account with exchange credentials      |
| `/accountEdit`      | Update an account's API key and secret                   |
| `/accountList`      | List all trading accounts                                |
| `/accountRemove`    | Remove a trading account                                 |
| `/accountTime`      | Show the current server time from an account's exchange  |
| `/buyLimit`         | Buy at a limit price, after a confirmation               |
| `/buyMarket`        | Buy at the market price, after a confirmation            |
| `/candle`           | Fetch OHLC candle data for a trading pair                |
| `/cancel`           | Leave the dialog that is waiting for an answer           |
| `/health`           | Show the CPU and memory use of the machine and the bot   |
| `/holdings`         | Show what each account holds, with value and profit      |
| `/marketDataAdd`    | Add a source of prices, or replace its API key           |
| `/marketDataList`   | List your market data sources                            |
| `/marketDataRemove` | Remove a market data source                              |
| `/myAddress`        | Show your address/ID on the current platform             |
| `/orderCancel`      | Cancel an open order, which a strategy may place again   |
| `/orderList`        | List open orders, except those for an amount of money    |
| `/price`            | Get the latest closing price for a trading pair          |
| `/sellLimit`        | Sell at a limit price, after a confirmation              |
| `/sellMarket`       | Sell at the market price, after a confirmation           |
| `/time`             | Display the current system time                          |
| `/uptime`           | Show how long the bot has been running                   |
| `/version`          | Display the platform SDK version                         |
| `/watchAdd`         | Create a price alert that monitors a pair at an interval |
| `/watchList`        | List all active price watches                            |
| `/watchRemove`      | Remove an active price watch                             |
| `/strategyAdd`      | Start a trading strategy on an account                   |
| `/strategyConfig`   | Show the configuration of a strategy                     |
| `/strategyCopy`     | Start the same strategy on another pair or account       |
| `/strategyList`     | List all strategies and whether they run                 |
| `/strategyRemove`   | Stop and remove a running strategy                       |
| `/strategyStart`    | Start a strategy again that stopped on an error          |
| `/strategyState`    | Show what a strategy has saved                           |
| `/reportAdd`        | Create a report (one-time or scheduled)                  |
| `/reportList`       | List all scheduled reports                               |
| `/reportRemove`     | Remove a scheduled report                                |
| `/yourAddress`      | Show the bot's address on the current platform           |

### Showing your holdings

`/holdings` lists every position of all your accounts with its amount, current value and unrealized profit. Add an account ID (`/holdings 2`) to see only that one. Amounts are in the account currency on Trading212, so exchange rate changes count towards the profit, and in the instrument's currency on Alpaca and Interactive Brokers.

### Adding a market data source

An account asks its own market data first. `/marketDataAdd` adds a source that is asked for every instrument the first one does not know. It serves all your accounts that borrow their market data, which today are those on Trading212. The bot tests the API key before it saves it, stores it encrypted and deletes your message with the key.

| Provider                    | What it adds                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------- |
| [EODHD](https://eodhd.com/) | Daily and weekly candles of Xetra listings. The free plan allows 20 requests a day. |

Adding a provider again replaces its key. `/marketDataList` shows the ID that `/marketDataRemove <id>` takes.

### Removing an account

Use `/accountList` to find the ID, then `/accountRemove <id>` to remove that account from the bot. This stops its strategies, price watches, scheduled reports and stop-fill notifications. The bot waits for the broker to confirm cancellation of open orders managed by candle strategies. Orders placed by account-wide strategies, including protective stops, stay at the broker.

If shutdown fails, the bot keeps the account and its order journal. Some sessions may already have stopped. Resolve the reported problem and retry the same command.

If another account uses this account for market data, remove that account's strategies and watches before removing the feed. The linked account stays in the bot with its data source cleared.

### Starting a Strategy

Use `/strategyAdd` to attach a trading strategy to an account. The format is:

```
/strategyAdd <strategyName> <accountId> <PAIR> [configJSON]
```

For example, to protect an existing AAPL position with a 5% stop-loss and 10% take-profit. The strategy named is the one that does nothing but guard a position it did not open — naming an entry strategy here would have it buy as well:

```
/strategyAdd @typedtrader/strategy-protected 1 AAPL,USD {"stopLossPct":"5","takeProfitPct":"10"}
```

To keep a stop under holdings that only ever moves up, three average daily ranges (ATR) below the latest high:

```
/strategyAdd @typedtrader/strategy-atr-trail 1 {"symbols":["NET/USD","EUNL/EUR"],"atrMultiple":3}
```

Each holding is named with the currency it is quoted in, which also tells apart listings that share a symbol. Listings on Xetra need a [market data source](#adding-a-market-data-source) for their daily candles. A holding with more than one open order is left alone, so merge several stops into one first.

### Controlling the bot from a terminal

A running bot also takes actions as JSON, from the machine or container it runs in. This lists the strategies and buys one share:

```bash
npm run -s control -- '{"action":"strategy.list"}'
npm run -s control -- '{"action":"order.place","account":1,"pair":"NET/USD","side":"BUY","size":"1","limit":"180"}'
```

The result is printed as JSON. A failure goes to stderr with exit code 1. The action can also come from stdin.

| Action            | Fields besides `action`                                                |
| ----------------- | ---------------------------------------------------------------------- |
| `account.list`    |                                                                        |
| `balances`        | `account`                                                              |
| `holdings`        | `account`                                                              |
| `quote`           | `account`, `pair`                                                      |
| `candles`         | `account`, `pair`, optional `interval` (`"1h"`) and `count`            |
| `orders`          | `account`, optional `pair`                                             |
| `order.place`     | `account`, `pair`, `side`, `size`, optional `limit` and `dryRun`       |
| `order.cancel`    | `account`, `pair`, `orderId`                                           |
| `strategy.list`   |                                                                        |
| `strategy.add`    | `account`, `strategy`, optional `config`, `pair` if it trades one pair |
| `strategy.start`  | `id`                                                                   |
| `strategy.remove` | `id`                                                                   |

- There is no dialog to confirm an order in, so everything that trades on a live account needs `"live": true` as well. An order with `"dryRun": true` is only previewed.
- Unknown fields are refused, so a misspelled `dryRun` does not place an order.
- The bot listens on a Unix socket that only its own user can open, not on a network port. `TYPEDTRADER_CONTROL_SOCKET` moves the socket, which is needed to run two bots on one machine.
- Actions run for the first user in `TELEGRAM_OWNER_IDS`.

## Motivation

The "@typedtrader/messaging" library provides a way to interact with your trading bots through messaging platforms. It's designed for traders who want to monitor and control their automated trading systems remotely without exposing public APIs.

## Security

The messaging bot stores each account's broker credentials encrypted, so a stolen disk or a leaked backup gives up no key:

- The `apiKey` and `apiSecret` columns are encrypted with AES-256-GCM, each value under its own random nonce
- The encryption key is derived from the `TYPEDTRADER_DB_ENCRYPTION_KEY` environment variable
- A value that another key wrote, or that was altered, fails to read instead of reaching a broker
- The rest of the database, such as account names and strategy settings, is stored as it is

> [!CAUTION]
>
> Always verify that you're communicating with your bot. Keep your credentials secure and never share them. This system is designed for personal use and should not be exposed to untrusted users.
