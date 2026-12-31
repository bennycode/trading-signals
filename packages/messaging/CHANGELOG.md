# Change Log

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.9.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fmessaging%400.8.0...%40typedtrader%2Fmessaging%400.9.0) (2026-12-31)

### Features

- **@typedtrader/exchange:** combine market data sources with a fallback ([#1588](https://github.com/bennycode/trading-signals/issues/1588)) ([d240cb0](https://github.com/bennycode/trading-signals/commit/d240cb0a8d0b087a5f021593b818c74051ccc3f3))
- **trading-strategies:** guard holdings in any currency with the ATR trail ([#1589](https://github.com/bennycode/trading-signals/issues/1589)) ([2722362](https://github.com/bennycode/trading-signals/commit/27223624f3bf387e77023c35ea2322a3e215c71f))

## [0.8.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fmessaging%400.7.0...%40typedtrader%2Fmessaging%400.8.0) (2026-12-31)

### ⚠ BREAKING CHANGES

- **@typedtrader/exchange:** name Trading212 instruments by their market symbols ([#1542](https://github.com/bennycode/trading-signals/issues/1542))
- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539))
- **@typedtrader/messaging:** store the database with node:sqlite and encrypt the credentials in it ([#1549](https://github.com/bennycode/trading-signals/issues/1549))

### Features

- **@typedtrader/exchange:** add Interactive Brokers and a profitable-exit-price helper ([#1480](https://github.com/bennycode/trading-signals/issues/1480)) ([e668e52](https://github.com/bennycode/trading-signals/commit/e668e52c9a17011db0e25bec493ed14996ed3d6b))
- **@typedtrader/exchange:** name Trading212 instruments by their market symbols ([#1542](https://github.com/bennycode/trading-signals/issues/1542)) ([fbf2092](https://github.com/bennycode/trading-signals/commit/fbf2092e25d7cb5669d4b8beb235cefc3642bffd))
- **@typedtrader/exchange:** share broker actions between the CLI and the bot ([#1585](https://github.com/bennycode/trading-signals/issues/1585)) ([5857380](https://github.com/bennycode/trading-signals/commit/5857380ed78b9321ffa68f3fbaa5e8588cac209a))
- **@typedtrader/messaging:** control the running bot from a terminal ([#1586](https://github.com/bennycode/trading-signals/issues/1586)) ([2a8f09b](https://github.com/bennycode/trading-signals/commit/2a8f09b3b6333ce962e5c647a9c5481f88293973))
- **@typedtrader/messaging:** let a strategy say how it wants to be woken ([#1514](https://github.com/bennycode/trading-signals/issues/1514)) ([7852eef](https://github.com/bennycode/trading-signals/commit/7852eef9a49ff85aada815f27dad015a1a00f9b0))
- **@typedtrader/messaging:** list and cancel open orders ([#1584](https://github.com/bennycode/trading-signals/issues/1584)) ([93b2d1c](https://github.com/bennycode/trading-signals/commit/93b2d1cdfaa0d6d68a0e594a24e5ce9cc5268d14))
- **@typedtrader/messaging:** list holdings with value and profit ([#1582](https://github.com/bennycode/trading-signals/issues/1582)) ([651963d](https://github.com/bennycode/trading-signals/commit/651963de8f686dd4bef7bff6931a739052a1a340))
- **@typedtrader/messaging:** mail every filled stop through Gmail when an app password is set ([#1546](https://github.com/bennycode/trading-signals/issues/1546)) ([15d2ab9](https://github.com/bennycode/trading-signals/commit/15d2ab90aaaf6980056ff695e08e9b7ac0463ec0))
- **@typedtrader/messaging:** name the symbols of an account strategy instead of * ([#1580](https://github.com/bennycode/trading-signals/issues/1580)) ([54a085e](https://github.com/bennycode/trading-signals/commit/54a085ec0c9ef04b313990265469bd4eb57b6c8d))
- **@typedtrader/messaging:** report every filled stop through pluggable notifiers ([#1545](https://github.com/bennycode/trading-signals/issues/1545)) ([07aef3a](https://github.com/bennycode/trading-signals/commit/07aef3a43407f679b51c3b0d2981b13181cabfba))
- **@typedtrader/messaging:** run account strategies on every broker, not only Alpaca ([#1543](https://github.com/bennycode/trading-signals/issues/1543)) ([23dded6](https://github.com/bennycode/trading-signals/commit/23dded65d4690b9210ddae0ad3538ad5f7960e8c))
- **@typedtrader/messaging:** start stopped strategies again and show their status ([#1583](https://github.com/bennycode/trading-signals/issues/1583)) ([62eb810](https://github.com/bennycode/trading-signals/commit/62eb8100eeb4f42e81a53951f4f13c7bac53b9ac))
- **@typedtrader/messaging:** store the database with node:sqlite and encrypt the credentials in it ([#1549](https://github.com/bennycode/trading-signals/issues/1549)) ([8d0b150](https://github.com/bennycode/trading-signals/commit/8d0b150ec4a4574b8fe3a647154f1f0733a5e1e0))
- **messaging:** keep instrument owners and the order journal in the database ([#1528](https://github.com/bennycode/trading-signals/issues/1528)) ([22a738a](https://github.com/bennycode/trading-signals/commit/22a738a26a82e2251f72f573ba07b1d97b27f139))
- **messaging:** run account strategies on one runtime per account ([#1529](https://github.com/bennycode/trading-signals/issues/1529)) ([b7335db](https://github.com/bennycode/trading-signals/commit/b7335dbc52faa41d2f33a40a8693eaf2b216253c))
- **messaging:** run candle strategies on their account runtime, beside account strategies ([#1537](https://github.com/bennycode/trading-signals/issues/1537)) ([081499a](https://github.com/bennycode/trading-signals/commit/081499a04925ef6451049e810a5443589cf4d3e7))

### Bug Fixes

- **@typedtrader/exchange:** place a refused quantity again at the precision Trading212 names ([#1571](https://github.com/bennycode/trading-signals/issues/1571)) ([186f48c](https://github.com/bennycode/trading-signals/commit/186f48c49b0f1e9f7d604fdeed1a47bb41e97609))
- **@typedtrader/messaging:** stop account sessions before deleting credentials ([#1559](https://github.com/bennycode/trading-signals/issues/1559)) ([978ab17](https://github.com/bennycode/trading-signals/commit/978ab173436c288a438fe3548ff4012498e42e3e))
- isolate broker sessions, restrict owner access and protect release credentials ([#1556](https://github.com/bennycode/trading-signals/issues/1556)) ([1e24613](https://github.com/bennycode/trading-signals/commit/1e24613ba4d6c03737116d6f4afa1b960b647f63))

### Code Refactoring

- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539)) ([bcc955d](https://github.com/bennycode/trading-signals/commit/bcc955d637bcd3b378183b9f869226c799c38ff2))

## [0.7.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fmessaging%400.6.0...%40typedtrader%2Fmessaging%400.7.0) (2026-11-22)

### Features

- **trading-strategies:** define strategies as rules instead of class hierarchies ([#1479](https://github.com/bennycode/trading-signals/issues/1479)) ([589a4fc](https://github.com/bennycode/trading-signals/commit/589a4fcfafd6182d0c21fb8fdbb57850f5c5e60a))

## [0.6.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fmessaging%400.5.5...%40typedtrader%2Fmessaging%400.6.0) (2026-11-11)

### Features

- **@typedtrader/messaging:** report the deployed commit on /version ([#1413](https://github.com/bennycode/trading-signals/issues/1413)) ([9e425e6](https://github.com/bennycode/trading-signals/commit/9e425e6efbc4ae6275775b25adc549b0a2a215be))

### Bug Fixes

- **@typedtrader/messaging:** refuse to start the Telegram bot without owner IDs ([#1409](https://github.com/bennycode/trading-signals/issues/1409)) ([52efbfb](https://github.com/bennycode/trading-signals/commit/52efbfb482404824731730c73f1bf0cd0c7e3ef3))
- **@typedtrader/messaging:** report the bot's package version on /version ([#1412](https://github.com/bennycode/trading-signals/issues/1412)) ([45a8878](https://github.com/bennycode/trading-signals/commit/45a8878297083e3a935fb8a39320fdaf83de38e4))

## [0.5.5](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.5.4...@typedtrader/messaging@0.5.5) (2026-08-11)

**Note:** Version bump only for package @typedtrader/messaging

## [0.5.4](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.5.3...@typedtrader/messaging@0.5.4) (2026-08-08)

**Note:** Version bump only for package @typedtrader/messaging

## [0.5.3](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.5.2...@typedtrader/messaging@0.5.3) (2026-08-02)

**Note:** Version bump only for package @typedtrader/messaging

## [0.5.2](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.5.1...@typedtrader/messaging@0.5.2) (2026-08-02)

### Bug Fixes

- format lerna-generated changelogs via the version lifecycle ([#1268](https://github.com/bennycode/trading-signals/issues/1268))

## [0.5.1](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.5.0...@typedtrader/messaging@0.5.1) (2026-08-02)

**Note:** Version bump only for package @typedtrader/messaging

## [0.5.0](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.4.0...@typedtrader/messaging@0.5.0) (2026-07-24)

### Features

- **@typedtrader/messaging:** Add live trading ([#993](https://github.com/bennycode/trading-signals/issues/993))
- **@typedtrader/messaging:** Allow messages only from owners ([#980](https://github.com/bennycode/trading-signals/issues/980))
- **@typedtrader/messaging:** Display diff when alert price is hit
- **exchange, trading-strategies, messaging:** Add strategy onMessage event ([#1063](https://github.com/bennycode/trading-signals/issues/1063))
- **exchange, trading-strategies, messaging:** auto-remove strategy after kill switch exits ([#1056](https://github.com/bennycode/trading-signals/issues/1056))
- **exchange:** Add Trading212 broker integration ([#1073](https://github.com/bennycode/trading-signals/issues/1073))
- **exchange:** Enforce 1-minute candle type for strategies ([#1006](https://github.com/bennycode/trading-signals/issues/1006))
- **messaging, trading-strategies, exchange, trading-signals-docs:** pino logging, ProtectedStrategy improvements, and docs schema reference ([#1050](https://github.com/bennycode/trading-signals/issues/1050))
- **messaging, trading-strategies:** Improve Telegram report delivery ([#1037](https://github.com/bennycode/trading-signals/issues/1037))
- **messaging, trading-strategies:** wizards, list tables, NoopStrategy
- **messaging:** Abstract messaging to support XMTP and Telegram ([#997](https://github.com/bennycode/trading-signals/issues/997))
- **messaging:** add /accountEdit command to update API credentials ([#1081](https://github.com/bennycode/trading-signals/issues/1081))
- **messaging:** Add /buyMarket, /sellMarket, /buyLimit, /sellLimit w… ([#1041](https://github.com/bennycode/trading-signals/issues/1041))
- **messaging:** Add /health command ([#1032](https://github.com/bennycode/trading-signals/issues/1032))
- **messaging:** add /strategyCopy command ([#1074](https://github.com/bennycode/trading-signals/issues/1074))
- **messaging:** Add account management ([#934](https://github.com/bennycode/trading-signals/issues/934))
- **messaging:** add log rotation via pino-roll ([#1051](https://github.com/bennycode/trading-signals/issues/1051))
- **messaging:** camelCase command names with case-insensitive matching ([#1046](https://github.com/bennycode/trading-signals/issues/1046))
- **messaging:** Don't process messages that were sent when being offline
- **messaging:** notify owner when strategies and watches start ([#1085](https://github.com/bennycode/trading-signals/issues/1085))
- **messaging:** run scheduled reports immediately on creation ([#1048](https://github.com/bennycode/trading-signals/issues/1048))
- **messaging:** support Trading212 in /accountAdd via a referenced data source ([#1088](https://github.com/bennycode/trading-signals/issues/1088))
- **messaging:** Update to XMTP Agent SDK v2 ([#933](https://github.com/bennycode/trading-signals/issues/933))
- **messenger:** Add /price ([#938](https://github.com/bennycode/trading-signals/issues/938))
- **messenger:** Add /watch command ([#939](https://github.com/bennycode/trading-signals/issues/939))
- **trading-signals:** convert ESLint configs to native TypeScript ([#1195](https://github.com/bennycode/trading-signals/issues/1195))
- **trading-strategies, exchange, messaging:** add S&P 500 heatmap report ([#1049](https://github.com/bennycode/trading-signals/issues/1049))
- **trading-strategies, messaging:** Add Scalp Scanner ([#1035](https://github.com/bennycode/trading-signals/issues/1035))
- **trading-strategies:** Add S&P500 ranking for Jegadeesh and Titman’s seminal paper ([#1000](https://github.com/bennycode/trading-signals/issues/1000))

### Bug Fixes

- **@typedtrader/messaging:** Fix timestamp comparison in candle watcher ([#982](https://github.com/bennycode/trading-signals/issues/982))
- **exchange, messaging:** kill-switch race + stock precision + fill order ID ([#1060](https://github.com/bennycode/trading-signals/issues/1060))
- **messaging, trading-strategies:** bind scheduled reports to an account ([#1086](https://github.com/bennycode/trading-signals/issues/1086))
- **messaging:** Deploy Meta data
- **messaging:** Deploy Meta data
- **messaging:** Fix module resolution problem
- **messaging:** harden Telegram ([#1078](https://github.com/bennycode/trading-signals/issues/1078))
- **messaging:** persist report lastRunAt so schedules survive restarts
- **messaging:** Receive platform info for Telegram
- **messaging:** run production worker without tsx watch ([#1128](https://github.com/bennycode/trading-signals/issues/1128))
- **messaging:** stop and alert the user on unrecoverable strategy errors ([#1100](https://github.com/bennycode/trading-signals/issues/1100))
- **messaging:** use index in strategyAdd callback_data
- **messaging:** use persisted config when running scheduled reports ([#1052](https://github.com/bennycode/trading-signals/issues/1052))
- **messaging:** wizard cancel/pivot, parallel conversations, no secrets in logs

# [0.4.0](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.3.4...@typedtrader/messaging@0.4.0) (2026-01-21)

### Features

- **messaging:** Add /help command ([#926](https://github.com/bennycode/trading-signals/issues/926)) ([3041d22](https://github.com/bennycode/trading-signals/commit/3041d224afa611ffcad56ba11bb5f937af30b614))

## [0.3.4](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.3.3...@typedtrader/messaging@0.3.4) (2025-12-31)

**Note:** Version bump only for package @typedtrader/messaging

## [0.3.3](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.3.2...@typedtrader/messaging@0.3.3) (2025-12-31)

### Bug Fixes

- Sync publication flow ([e5d27e9](https://github.com/bennycode/trading-signals/commit/e5d27e97f79cc677fb14caaad3e9352f61132374))

## [0.3.2](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.3.1...@typedtrader/messaging@0.3.2) (2025-12-31)

**Note:** Version bump only for package @typedtrader/messaging

## [0.3.1](https://github.com/bennycode/trading-signals/compare/@typedtrader/messaging@0.3.0...@typedtrader/messaging@0.3.1) (2025-12-31)

**Note:** Version bump only for package @typedtrader/messaging

# 0.3.0 (2025-12-31)

### Features

- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))

# 0.2.0 (2025-12-31)

### Features

- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))
