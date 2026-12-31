# Change Log

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.8.0](https://github.com/bennycode/trading-signals/compare/trading-strategies%400.7.0...trading-strategies%400.8.0) (2026-12-31)

### Features

- **trading-strategies:** guard holdings in any currency with the ATR trail ([#1589](https://github.com/bennycode/trading-signals/issues/1589)) ([2722362](https://github.com/bennycode/trading-signals/commit/27223624f3bf387e77023c35ea2322a3e215c71f))

### Bug Fixes

- **@typedtrader/exchange:** stop only the shares Trading212 can sell ([#1653](https://github.com/bennycode/trading-signals/issues/1653)) ([be36e19](https://github.com/bennycode/trading-signals/commit/be36e19977549ba7c9658e50d97d4a474134b116))

## [0.7.0](https://github.com/bennycode/trading-signals/compare/trading-strategies%400.6.0...trading-strategies%400.7.0) (2026-12-31)

### ⚠ BREAKING CHANGES

- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539))

### Features

- **@typedtrader/exchange:** simulate protective stop orders in the mock broker ([#1521](https://github.com/bennycode/trading-signals/issues/1521)) ([16dccf2](https://github.com/bennycode/trading-signals/commit/16dccf2e64ea2528ba4c24c35cfe3767d9fa59af))
- **@typedtrader/messaging:** let a strategy say how it wants to be woken ([#1514](https://github.com/bennycode/trading-signals/issues/1514)) ([7852eef](https://github.com/bennycode/trading-signals/commit/7852eef9a49ff85aada815f27dad015a1a00f9b0))
- **candles, exchange:** add one-minute datasets and ensureEnv ([#1606](https://github.com/bennycode/trading-signals/issues/1606)) ([e9ee653](https://github.com/bennycode/trading-signals/commit/e9ee653e24da4754d8b5cf153cfad755aac02604))
- **messaging:** run account strategies on one runtime per account ([#1529](https://github.com/bennycode/trading-signals/issues/1529)) ([b7335db](https://github.com/bennycode/trading-signals/commit/b7335dbc52faa41d2f33a40a8693eaf2b216253c))
- **messaging:** run candle strategies on their account runtime, beside account strategies ([#1537](https://github.com/bennycode/trading-signals/issues/1537)) ([081499a](https://github.com/bennycode/trading-signals/commit/081499a04925ef6451049e810a5443589cf4d3e7))
- **trading-strategies:** buy at market in the regular session, and swap a resting entry limit for it ([#1533](https://github.com/bennycode/trading-signals/issues/1533)) ([b642e7b](https://github.com/bennycode/trading-signals/commit/b642e7b13a2d10e706b22bcf5b7e49c865f056af))
- **trading-strategies:** expose the stop price calculation of AtrTrail ([#1576](https://github.com/bennycode/trading-signals/issues/1576)) ([9962e84](https://github.com/bennycode/trading-signals/commit/9962e8406a587a544b401f2e9ecd0afbe15b9a0a))
- **trading-strategies:** hold the S&P 500's momentum leaders as an account strategy ([#1527](https://github.com/bennycode/trading-signals/issues/1527)) ([218d950](https://github.com/bennycode/trading-signals/commit/218d95052776eb628bc5fce3f7e0100827e031ff))
- **trading-strategies:** let a strategy advise a protective stop ([#1517](https://github.com/bennycode/trading-signals/issues/1517)) ([ff1c9f0](https://github.com/bennycode/trading-signals/commit/ff1c9f098ad15e7ba702870f89f53bfedac2f274))
- **trading-strategies:** let the momentum portfolio be given holdings it does not own ([#1551](https://github.com/bennycode/trading-signals/issues/1551)) ([30abfcd](https://github.com/bennycode/trading-signals/commit/30abfcd25d692cd5f5e46e7812720fc725549670))
- **trading-strategies:** let the momentum portfolio enter new names outside regular hours ([#1530](https://github.com/bennycode/trading-signals/issues/1530)) ([5d4cebd](https://github.com/bennycode/trading-signals/commit/5d4cebd79f343bf19c79c70a52f60540d4d76389))
- **trading-strategies:** read each broker account in one place ([#1524](https://github.com/bennycode/trading-signals/issues/1524)) ([237ea4b](https://github.com/bennycode/trading-signals/commit/237ea4b3417284be9d3aa0865dfdf30e9ccb1b08))
- **trading-strategies:** route every order on an account through one writer ([#1525](https://github.com/bennycode/trading-signals/issues/1525)) ([4d67c07](https://github.com/bennycode/trading-signals/commit/4d67c07b763fca10a5ffcbddf63a3e182d45dd06))
- **trading-strategies:** run strategies that decide about many instruments on one account ([#1526](https://github.com/bennycode/trading-signals/issues/1526)) ([9785c95](https://github.com/bennycode/trading-signals/commit/9785c95be97be2354a79d3ac33bf97681d6e858f))
- **trading-strategies:** run the built-in strategies on the account runtime ([#1535](https://github.com/bennycode/trading-signals/issues/1535)) ([aa53e0c](https://github.com/bennycode/trading-signals/commit/aa53e0c6fa2385bee38936e4f1fc8d096e2bf075))
- **trading-strategies:** score chart health out of 100 ([#1485](https://github.com/bennycode/trading-signals/issues/1485)) ([70a6fc4](https://github.com/bennycode/trading-signals/commit/70a6fc40558c0cb9cc3ee388433ac82c2854cfe0))
- **trading-strategies:** search a strategy's settings for the best backtest ([#1557](https://github.com/bennycode/trading-signals/issues/1557)) ([744dcd9](https://github.com/bennycode/trading-signals/commit/744dcd9b7bedff6602965a7f1cec27475491b1f1))
- **trading-strategies:** take over a stop placed by hand in AtrTrail ([#1579](https://github.com/bennycode/trading-signals/issues/1579)) ([f409a52](https://github.com/bennycode/trading-signals/commit/f409a5261a294831c5527c6691c8f43f24c8a336))
- **trading-strategies:** trail a resting stop under held positions by an ATR multiple ([#1541](https://github.com/bennycode/trading-signals/issues/1541)) ([b7164cf](https://github.com/bennycode/trading-signals/commit/b7164cfbdca87262764c437bdf4cc573c437d807))
- **trading-strategies:** warm up AtrPercent on a whole candle series ([#1570](https://github.com/bennycode/trading-signals/issues/1570)) ([3ed5599](https://github.com/bennycode/trading-signals/commit/3ed5599dd9705932719dc446ec26690ecdfdfc5b))

### Bug Fixes

- **@typedtrader/candles:** ship standalone types and test packed consumers ([#1563](https://github.com/bennycode/trading-signals/issues/1563)) ([23e3f26](https://github.com/bennycode/trading-signals/commit/23e3f26b1bfe6c380b56852a2aa8feec57b81beb))
- **@typedtrader/exchange:** keep simulated market buys within the available cash ([#1616](https://github.com/bennycode/trading-signals/issues/1616)) ([1fb67e4](https://github.com/bennycode/trading-signals/commit/1fb67e4029fd7c367a81d10a915db118ceb70920))
- **@typedtrader/exchange:** prevent duplicate orders after ambiguous responses ([#1562](https://github.com/bennycode/trading-signals/issues/1562)) ([f96df83](https://github.com/bennycode/trading-signals/commit/f96df830d55e9d9aaaa74de084d930e9b0048293))
- **@typedtrader/exchange:** report the fee of crypto fills on Alpaca ([#1618](https://github.com/bennycode/trading-signals/issues/1618)) ([a33a5f2](https://github.com/bennycode/trading-signals/commit/a33a5f2e4beca8f7348c94f83dcc8f0ff208a59f))
- **trading-strategies:** average every partial exit into the win rate cycle ([#1555](https://github.com/bennycode/trading-signals/issues/1555)) ([319ec10](https://github.com/bennycode/trading-signals/commit/319ec106cfe0cc6fa00489822b469b66ee3cbdc4))
- **trading-strategies:** correct win rate, early-stopped runs and buy-and-hold in backtests ([#1617](https://github.com/bennycode/trading-signals/issues/1617)) ([9e8bbfb](https://github.com/bennycode/trading-signals/commit/9e8bbfb37ee6da9a9ea2e94ecfb0923a0bd2f825))
- **trading-strategies:** count fees in the win rate and streaks ([#1603](https://github.com/bennycode/trading-signals/issues/1603)) ([854d84e](https://github.com/bennycode/trading-signals/commit/854d84e5390f896b6ddefc66ae84eb772e9ff748))
- **trading-strategies:** cover fees in the Scalp sell price ([#1604](https://github.com/bennycode/trading-signals/issues/1604)) ([8252f06](https://github.com/bennycode/trading-signals/commit/8252f068b84bfde4befac8d6ace485676b4e6866))
- **trading-strategies:** feed volume indicators the bar volume in every() ([#1566](https://github.com/bennycode/trading-signals/issues/1566)) ([f41e1ae](https://github.com/bennycode/trading-signals/commit/f41e1ae958f925f1e3145c129f534cac9b83843f))
- **trading-strategies:** give the chart-health tests the time their indicator math takes ([#1550](https://github.com/bennycode/trading-signals/issues/1550)) ([839d9c8](https://github.com/bennycode/trading-signals/commit/839d9c895f78ef08eb397c8cc725dc08a96fc643))
- **trading-strategies:** put the previous stop back when its replacement is refused ([#1575](https://github.com/bennycode/trading-signals/issues/1575)) ([f867eb4](https://github.com/bennycode/trading-signals/commit/f867eb439d2248ad32c58c890d2bc750f5dc7d79))

### Code Refactoring

- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539)) ([bcc955d](https://github.com/bennycode/trading-signals/commit/bcc955d637bcd3b378183b9f869226c799c38ff2))

## [0.6.0](https://github.com/bennycode/trading-signals/compare/trading-strategies%400.5.0...trading-strategies%400.6.0) (2026-11-22)

### Features

- **trading-strategies:** define strategies as rules instead of class hierarchies ([#1479](https://github.com/bennycode/trading-signals/issues/1479)) ([589a4fc](https://github.com/bennycode/trading-signals/commit/589a4fcfafd6182d0c21fb8fdbb57850f5c5e60a))

### Bug Fixes

- **trading-strategies:** tear sessions down from onFill ([#1476](https://github.com/bennycode/trading-signals/issues/1476)) ([2c38baa](https://github.com/bennycode/trading-signals/commit/2c38baadf7bced6cdd11128671d721cfb1e7c148))

## [0.5.0](https://github.com/bennycode/trading-signals/compare/trading-strategies%400.4.5...trading-strategies%400.5.0) (2026-11-11)

### Features

- **exchange:** configurable slippage in BrokerMock ([#1279](https://github.com/bennycode/trading-signals/issues/1279)) ([280e3e5](https://github.com/bennycode/trading-signals/commit/280e3e5183403156c0534659faf8c7070d904233))
- **trading-signals-docs:** move the trading knowledge to the website ([#1377](https://github.com/bennycode/trading-signals/issues/1377)) ([43f6425](https://github.com/bennycode/trading-signals/commit/43f642566163806bc78316a3a74305cc52e6b253))
- **trading-signals-vocs:** add Vocs documentation site with interactive demos and backtesting ([#1318](https://github.com/bennycode/trading-signals/issues/1318)) ([2331df3](https://github.com/bennycode/trading-signals/commit/2331df355467d549fd56e8c80f818e9c4463c049))
- **trading-strategies:** add BatchedIndicator to run indicators on a larger timeframe ([#1414](https://github.com/bennycode/trading-signals/issues/1414)) ([e94bf7d](https://github.com/bennycode/trading-signals/commit/e94bf7dfceb12e87c70e72f506c93e6caf12f56d))
- **trading-strategies:** add performance risk metrics ([#1316](https://github.com/bennycode/trading-signals/issues/1316)) ([62985e1](https://github.com/bennycode/trading-signals/commit/62985e1ed759e08881410bb7672b01271e6f3baf))

### Bug Fixes

- **@typedtrader/exchange:** request split- and spin-off-adjusted stock bars ([#1424](https://github.com/bennycode/trading-signals/issues/1424)) ([0550403](https://github.com/bennycode/trading-signals/commit/05504034aef41ca4cd366f8d314ff02fdef81640))
- **@typedtrader/exchange:** stop charging the crypto commission on stocks ([#1365](https://github.com/bennycode/trading-signals/issues/1365)) ([3cb4709](https://github.com/bennycode/trading-signals/commit/3cb4709660142fb328a43f314270e495b8411fa4))
- **trading-strategies:** call strategy init in BacktestExecutor ([#1373](https://github.com/bennycode/trading-signals/issues/1373)) ([752cc2b](https://github.com/bennycode/trading-signals/commit/752cc2b06b994ee27c4b341c06d51b8cf1f0e8bb))
- **trading-strategies:** serve restored state to the strategy, not just the snapshot ([#1430](https://github.com/bennycode/trading-signals/issues/1430)) ([2d0c4ee](https://github.com/bennycode/trading-signals/commit/2d0c4eeca504c1dad2c729c8b2c3e84f95fd52d2))
- **trading-strategies:** track the position a fill actually delivered ([#1353](https://github.com/bennycode/trading-signals/issues/1353)) ([fc625a3](https://github.com/bennycode/trading-signals/commit/fc625a369546261dd4ef2c2af1b735e29cecaad4))

## [0.4.5](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.4.4...trading-strategies@0.4.5) (2026-08-11)

**Note:** Version bump only for package trading-strategies

## [0.4.4](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.4.3...trading-strategies@0.4.4) (2026-08-08)

**Note:** Version bump only for package trading-strategies

## [0.4.3](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.4.2...trading-strategies@0.4.3) (2026-08-02)

**Note:** Version bump only for package trading-strategies

## [0.4.2](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.4.1...trading-strategies@0.4.2) (2026-08-02)

### Bug Fixes

- format lerna-generated changelogs via the version lifecycle ([#1268](https://github.com/bennycode/trading-signals/issues/1268))
- **trading-signals, trading-strategies, candles, exchange:** add repository metadata for npm provenance ([#1267](https://github.com/bennycode/trading-signals/issues/1267))

## [0.4.1](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.4.0...trading-strategies@0.4.1) (2026-08-02)

**Note:** Version bump only for package trading-strategies

## [0.4.0](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.3.5...trading-strategies@0.4.0) (2026-07-24)

### Features

- **@typedtrader/messaging:** Add live trading ([#993](https://github.com/bennycode/trading-signals/issues/993))
- **exchange, trading-strategies, messaging:** Add strategy onMessage event ([#1063](https://github.com/bennycode/trading-signals/issues/1063))
- **exchange, trading-strategies, messaging:** auto-remove strategy after kill switch exits ([#1056](https://github.com/bennycode/trading-signals/issues/1056))
- **exchange:** Add Trading212 broker integration ([#1073](https://github.com/bennycode/trading-signals/issues/1073))
- **exchange:** Enforce 1-minute candle type for strategies ([#1006](https://github.com/bennycode/trading-signals/issues/1006))
- **messaging, trading-strategies, exchange, trading-signals-docs:** pino logging, ProtectedStrategy improvements, and docs schema reference ([#1050](https://github.com/bennycode/trading-signals/issues/1050))
- **messaging, trading-strategies:** Improve Telegram report delivery ([#1037](https://github.com/bennycode/trading-signals/issues/1037))
- **messaging, trading-strategies:** wizards, list tables, NoopStrategy
- **messaging:** support Trading212 in /accountAdd via a referenced data source ([#1088](https://github.com/bennycode/trading-signals/issues/1088))
- **messenger:** Add /watch command ([#939](https://github.com/bennycode/trading-signals/issues/939))
- **trading-signals-docs:** Add Backtesting ([#977](https://github.com/bennycode/trading-signals/issues/977))
- **trading-signals:** convert ESLint configs to native TypeScript ([#1195](https://github.com/bennycode/trading-signals/issues/1195))
- **trading-strategies, exchange, messaging:** add S&P 500 heatmap report ([#1049](https://github.com/bennycode/trading-signals/issues/1049))
- **trading-strategies, messaging:** Add Scalp Scanner ([#1035](https://github.com/bennycode/trading-signals/issues/1035))
- **trading-strategies, trading-signals-docs:** add TrailingStopStrategy ([#1062](https://github.com/bennycode/trading-signals/issues/1062))
- **trading-strategies, trading-signals-docs:** ProtectedStrategy rollout + backtester protection modal ([#1047](https://github.com/bennycode/trading-signals/issues/1047))
- **trading-strategies:** add configurable SMA crossover strategy ([#1186](https://github.com/bennycode/trading-signals/issues/1186))
- **trading-strategies:** Add GuardedStrategy base class with stop-loss and take-profit kill switches ([#1040](https://github.com/bennycode/trading-signals/issues/1040))
- **trading-strategies:** Add MeanReversionStrategy ([#1030](https://github.com/bennycode/trading-signals/issues/1030))
- **trading-strategies:** Add MultiIndicatorConfluenceStrategy ([#972](https://github.com/bennycode/trading-signals/issues/972))
- **trading-strategies:** Add S&P500 ranking for Jegadeesh and Titman’s seminal paper ([#1000](https://github.com/bennycode/trading-signals/issues/1000))
- **trading-strategies:** add volatility trailing-stop utils ([#1126](https://github.com/bennycode/trading-signals/issues/1126))
- **trading-strategies:** anchor S&P 500 momentum to exchange time and add rank deltas ([#1135](https://github.com/bennycode/trading-signals/issues/1135))
- **trading-strategies:** emit onMessage on TrailingStopStrategy peak ratchet ([#1072](https://github.com/bennycode/trading-signals/issues/1072))
- **trading-strategies:** fingerprint the momentum report result ([#1140](https://github.com/bennycode/trading-signals/issues/1140))
- **trading-strategies:** Render Top Picks for Scalping as monospace table ([#1038](https://github.com/bennycode/trading-signals/issues/1038))
- **trading-strategies:** tag strategies with market types ([#1064](https://github.com/bennycode/trading-signals/issues/1064))

### Bug Fixes

- **messaging, trading-strategies:** bind scheduled reports to an account ([#1086](https://github.com/bennycode/trading-signals/issues/1086))
- **messaging:** run production worker without tsx watch ([#1128](https://github.com/bennycode/trading-signals/issues/1128))
- **trading-strategies:** auto-remove a trailing stop when its position is gone ([#1139](https://github.com/bennycode/trading-signals/issues/1139))
- **trading-strategies:** declare ms as a runtime dependency ([#1202](https://github.com/bennycode/trading-signals/issues/1202))
- **trading-strategies:** remove 12m Ago column and rename Now to Price in S&P 500 Momentum report ([#1044](https://github.com/bennycode/trading-signals/issues/1044))
- **trading-strategies:** Share TELEGRAM_TABLE_NAME_MAX across reports ([#1042](https://github.com/bennycode/trading-signals/issues/1042))
- **trading-strategies:** trailing stop guards all available size ([#1119](https://github.com/bennycode/trading-signals/issues/1119))

## [0.3.5](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.3.4...trading-strategies@0.3.5) (2026-01-21)

**Note:** Version bump only for package trading-strategies

## [0.3.4](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.3.3...trading-strategies@0.3.4) (2025-12-31)

**Note:** Version bump only for package trading-strategies

## [0.3.3](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.3.2...trading-strategies@0.3.3) (2025-12-31)

### Bug Fixes

- Sync publication flow ([e5d27e9](https://github.com/bennycode/trading-signals/commit/e5d27e97f79cc677fb14caaad3e9352f61132374))

## [0.3.2](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.3.1...trading-strategies@0.3.2) (2025-12-31)

**Note:** Version bump only for package trading-strategies

## [0.3.1](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.3.0...trading-strategies@0.3.1) (2025-12-31)

**Note:** Version bump only for package trading-strategies

# [0.3.0](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.1.0...trading-strategies@0.3.0) (2025-12-31)

### Features

- **@typedtrader/exchange:** Add CandleBatcher ([#907](https://github.com/bennycode/trading-signals/issues/907)) ([712baff](https://github.com/bennycode/trading-signals/commit/712baff5bf622c211d03b727182669f073ceecdf))
- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))

# [0.2.0](https://github.com/bennycode/trading-signals/compare/trading-strategies@0.1.0...trading-strategies@0.2.0) (2025-12-31)

### Features

- **@typedtrader/exchange:** Add CandleBatcher ([#907](https://github.com/bennycode/trading-signals/issues/907)) ([712baff](https://github.com/bennycode/trading-signals/commit/712baff5bf622c211d03b727182669f073ceecdf))
- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))

# 0.1.0 (2025-12-10)

### Features

- **trading-strategies:** Add Trading Strategies ([#906](https://github.com/bennycode/trading-signals/issues/906)) ([a2abe54](https://github.com/bennycode/trading-signals/commit/a2abe54961ba80af633483c236e4160a5c4e0e03))
