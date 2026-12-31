# Change Log

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.7.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange%400.6.0...%40typedtrader%2Fexchange%400.7.0) (2026-12-31)

### Features

- **@typedtrader/exchange:** combine market data sources with a fallback ([#1588](https://github.com/bennycode/trading-signals/issues/1588)) ([d240cb0](https://github.com/bennycode/trading-signals/commit/d240cb0a8d0b087a5f021593b818c74051ccc3f3))
- **trading-strategies:** guard holdings in any currency with the ATR trail ([#1589](https://github.com/bennycode/trading-signals/issues/1589)) ([2722362](https://github.com/bennycode/trading-signals/commit/27223624f3bf387e77023c35ea2322a3e215c71f))

### Bug Fixes

- **@typedtrader/exchange:** stop only the shares Trading212 can sell ([#1653](https://github.com/bennycode/trading-signals/issues/1653)) ([be36e19](https://github.com/bennycode/trading-signals/commit/be36e19977549ba7c9658e50d97d4a474134b116))

## [0.6.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange%400.5.0...%40typedtrader%2Fexchange%400.6.0) (2026-12-31)

### ⚠ BREAKING CHANGES

- **@typedtrader/exchange:** name Trading212 instruments by their market symbols ([#1542](https://github.com/bennycode/trading-signals/issues/1542))
- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539))

### Features

- **@typedtrader/exchange:** add Alpha Vantage and EODHD as market data sources ([#1435](https://github.com/bennycode/trading-signals/issues/1435)) ([a19f803](https://github.com/bennycode/trading-signals/commit/a19f803434dba3f37378beec9ca6d94fe4cf6a2f))
- **@typedtrader/exchange:** add Interactive Brokers and a profitable-exit-price helper ([#1480](https://github.com/bennycode/trading-signals/issues/1480)) ([e668e52](https://github.com/bennycode/trading-signals/commit/e668e52c9a17011db0e25bec493ed14996ed3d6b))
- **@typedtrader/exchange:** add NewsSource with Alpaca as the first provider ([#1553](https://github.com/bennycode/trading-signals/issues/1553)) ([e02a2d2](https://github.com/bennycode/trading-signals/commit/e02a2d2ccb80bdf3621825e5548a4980572a53d9))
- **@typedtrader/exchange:** let a caller choose the client id an order is placed with ([#1522](https://github.com/bennycode/trading-signals/issues/1522)) ([2fb769b](https://github.com/bennycode/trading-signals/commit/2fb769b6595be070b18fb9fe2f27540deab359a0))
- **@typedtrader/exchange:** look up the GICS sector fund of an S&P 500 member ([#1573](https://github.com/bennycode/trading-signals/issues/1573)) ([4c9829e](https://github.com/bennycode/trading-signals/commit/4c9829e164f3525d07bd89e51d03db5864331344))
- **@typedtrader/exchange:** move a resting stop through the broker ([#1513](https://github.com/bennycode/trading-signals/issues/1513)) ([688e860](https://github.com/bennycode/trading-signals/commit/688e860b390a2ce78996d2a568d4bb0b60ce4c7c))
- **@typedtrader/exchange:** name Trading212 instruments by their market symbols ([#1542](https://github.com/bennycode/trading-signals/issues/1542)) ([fbf2092](https://github.com/bennycode/trading-signals/commit/fbf2092e25d7cb5669d4b8beb235cefc3642bffd))
- **@typedtrader/exchange:** place stop orders on Trading212 and IBKR ([#1486](https://github.com/bennycode/trading-signals/issues/1486)) ([b92c127](https://github.com/bennycode/trading-signals/commit/b92c12737dc1da39b936b488d35b4c9678f32eda))
- **@typedtrader/exchange:** read candles for many instruments in one request ([#1516](https://github.com/bennycode/trading-signals/issues/1516)) ([3d6a418](https://github.com/bennycode/trading-signals/commit/3d6a418295a464bbe847c47bb2231a7b0b2bd4e7))
- **@typedtrader/exchange:** share broker actions between the CLI and the bot ([#1585](https://github.com/bennycode/trading-signals/issues/1585)) ([5857380](https://github.com/bennycode/trading-signals/commit/5857380ed78b9321ffa68f3fbaa5e8588cac209a))
- **@typedtrader/exchange:** simulate protective stop orders in the mock broker ([#1521](https://github.com/bennycode/trading-signals/issues/1521)) ([16dccf2](https://github.com/bennycode/trading-signals/commit/16dccf2e64ea2528ba4c24c35cfe3767d9fa59af))
- **@typedtrader/messaging:** control the running bot from a terminal ([#1586](https://github.com/bennycode/trading-signals/issues/1586)) ([2a8f09b](https://github.com/bennycode/trading-signals/commit/2a8f09b3b6333ce962e5c647a9c5481f88293973))
- **@typedtrader/messaging:** list and cancel open orders ([#1584](https://github.com/bennycode/trading-signals/issues/1584)) ([93b2d1c](https://github.com/bennycode/trading-signals/commit/93b2d1cdfaa0d6d68a0e594a24e5ce9cc5268d14))
- **@typedtrader/messaging:** list holdings with value and profit ([#1582](https://github.com/bennycode/trading-signals/issues/1582)) ([651963d](https://github.com/bennycode/trading-signals/commit/651963de8f686dd4bef7bff6931a739052a1a340))
- **@typedtrader/messaging:** report every filled stop through pluggable notifiers ([#1545](https://github.com/bennycode/trading-signals/issues/1545)) ([07aef3a](https://github.com/bennycode/trading-signals/commit/07aef3a43407f679b51c3b0d2981b13181cabfba))
- **@typedtrader/messaging:** start stopped strategies again and show their status ([#1583](https://github.com/bennycode/trading-signals/issues/1583)) ([62eb810](https://github.com/bennycode/trading-signals/commit/62eb8100eeb4f42e81a53951f4f13c7bac53b9ac))
- **candles, exchange:** add one-minute datasets and ensureEnv ([#1606](https://github.com/bennycode/trading-signals/issues/1606)) ([e9ee653](https://github.com/bennycode/trading-signals/commit/e9ee653e24da4754d8b5cf153cfad755aac02604))
- **messaging:** run candle strategies on their account runtime, beside account strategies ([#1537](https://github.com/bennycode/trading-signals/issues/1537)) ([081499a](https://github.com/bennycode/trading-signals/commit/081499a04925ef6451049e810a5443589cf4d3e7))
- **trading-strategies:** run the built-in strategies on the account runtime ([#1535](https://github.com/bennycode/trading-signals/issues/1535)) ([aa53e0c](https://github.com/bennycode/trading-signals/commit/aa53e0c6fa2385bee38936e4f1fc8d096e2bf075))
- **trading-strategies:** score chart health out of 100 ([#1485](https://github.com/bennycode/trading-signals/issues/1485)) ([70a6fc4](https://github.com/bennycode/trading-signals/commit/70a6fc40558c0cb9cc3ee388433ac82c2854cfe0))

### Bug Fixes

- **@typedtrader/candles:** ship standalone types and test packed consumers ([#1563](https://github.com/bennycode/trading-signals/issues/1563)) ([23e3f26](https://github.com/bennycode/trading-signals/commit/23e3f26b1bfe6c380b56852a2aa8feec57b81beb))
- **@typedtrader/exchange:** hold the cash that open Alpaca buy orders have spoken for ([#1523](https://github.com/bennycode/trading-signals/issues/1523)) ([be8c47a](https://github.com/bennycode/trading-signals/commit/be8c47ac750b303dceeb7f7a0f44ca24d3b8352d))
- **@typedtrader/exchange:** keep simulated market buys within the available cash ([#1616](https://github.com/bennycode/trading-signals/issues/1616)) ([1fb67e4](https://github.com/bennycode/trading-signals/commit/1fb67e4029fd7c367a81d10a915db118ceb70920))
- **@typedtrader/exchange:** measure a batched candle's change against its open ([#1531](https://github.com/bennycode/trading-signals/issues/1531)) ([4fbe732](https://github.com/bennycode/trading-signals/commit/4fbe732ef69ce29539c4341caba159d431be98bb))
- **@typedtrader/exchange:** place a refused quantity again at the precision Trading212 names ([#1571](https://github.com/bennycode/trading-signals/issues/1571)) ([186f48c](https://github.com/bennycode/trading-signals/commit/186f48c49b0f1e9f7d604fdeed1a47bb41e97609))
- **@typedtrader/exchange:** prevent duplicate orders after ambiguous responses ([#1562](https://github.com/bennycode/trading-signals/issues/1562)) ([f96df83](https://github.com/bennycode/trading-signals/commit/f96df830d55e9d9aaaa74de084d930e9b0048293))
- **@typedtrader/exchange:** read a Trading212 account's info once, not on every balance read ([#1544](https://github.com/bennycode/trading-signals/issues/1544)) ([663b83f](https://github.com/bennycode/trading-signals/commit/663b83f0c87a5e8c08cd0fae6c8d4d8704d06297))
- **@typedtrader/exchange:** read fresh IBKR positions and convert cash into currencies never held ([#1615](https://github.com/bennycode/trading-signals/issues/1615)) ([7929cba](https://github.com/bennycode/trading-signals/commit/7929cba271df5ad8325638bf48708f21f7946ea8))
- **@typedtrader/exchange:** reconnect the Alpaca trading stream after it drops ([#1532](https://github.com/bennycode/trading-signals/issues/1532)) ([43a9ce7](https://github.com/bennycode/trading-signals/commit/43a9ce78efa88b69e92130527b8eba69620b0556))
- **@typedtrader/exchange:** report the fee of crypto fills on Alpaca ([#1618](https://github.com/bennycode/trading-signals/issues/1618)) ([a33a5f2](https://github.com/bennycode/trading-signals/commit/a33a5f2e4beca8f7348c94f83dcc8f0ff208a59f))
- **@typedtrader/messaging:** stop account sessions before deleting credentials ([#1559](https://github.com/bennycode/trading-signals/issues/1559)) ([978ab17](https://github.com/bennycode/trading-signals/commit/978ab173436c288a438fe3548ff4012498e42e3e))
- **exchange:** count a Trading212 account's cash in the currency of the instrument it buys ([#1536](https://github.com/bennycode/trading-signals/issues/1536)) ([f578af7](https://github.com/bennycode/trading-signals/commit/f578af7ecc72f596994da61c7573ea5f420fc748))
- isolate broker sessions, restrict owner access and protect release credentials ([#1556](https://github.com/bennycode/trading-signals/issues/1556)) ([1e24613](https://github.com/bennycode/trading-signals/commit/1e24613ba4d6c03737116d6f4afa1b960b647f63))
- **trading-strategies:** put the previous stop back when its replacement is refused ([#1575](https://github.com/bennycode/trading-signals/issues/1575)) ([f867eb4](https://github.com/bennycode/trading-signals/commit/f867eb439d2248ad32c58c890d2bc750f5dc7d79))

### Code Refactoring

- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539)) ([bcc955d](https://github.com/bennycode/trading-signals/commit/bcc955d637bcd3b378183b9f869226c799c38ff2))

## [0.5.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange%400.4.0...%40typedtrader%2Fexchange%400.5.0) (2026-11-22)

### Features

- **trading-strategies:** define strategies as rules instead of class hierarchies ([#1479](https://github.com/bennycode/trading-signals/issues/1479)) ([589a4fc](https://github.com/bennycode/trading-signals/commit/589a4fcfafd6182d0c21fb8fdbb57850f5c5e60a))

## [0.4.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange%400.3.3...%40typedtrader%2Fexchange%400.4.0) (2026-11-11)

### Features

- **@typedtrader/exchange-cli:** report the venue, tradability and fractions of an instrument ([#1363](https://github.com/bennycode/trading-signals/issues/1363)) ([157c6cd](https://github.com/bennycode/trading-signals/commit/157c6cd8983b49f8346181464fc1919e98a9c9b3))
- **@typedtrader/exchange:** add a broker CLI ([#1355](https://github.com/bennycode/trading-signals/issues/1355)) ([096c410](https://github.com/bennycode/trading-signals/commit/096c41038eaba9528b6de09a8eb1815b9d18effa))
- **@typedtrader/exchange:** pick the Alpaca data feed from the account's subscription ([#1375](https://github.com/bennycode/trading-signals/issues/1375)) ([3710cc5](https://github.com/bennycode/trading-signals/commit/3710cc56caaa82f4bc3b43a7b23944890f1e0954))
- **exchange:** configurable slippage in BrokerMock ([#1279](https://github.com/bennycode/trading-signals/issues/1279)) ([280e3e5](https://github.com/bennycode/trading-signals/commit/280e3e5183403156c0534659faf8c7070d904233))
- **trading-signals-vocs:** add Vocs documentation site with interactive demos and backtesting ([#1318](https://github.com/bennycode/trading-signals/issues/1318)) ([2331df3](https://github.com/bennycode/trading-signals/commit/2331df355467d549fd56e8c80f818e9c4463c049))

### Bug Fixes

- **@typedtrader/exchange:** drop a first batch that started mid-interval in CandleBatcher ([#1417](https://github.com/bennycode/trading-signals/issues/1417)) ([15dee1e](https://github.com/bennycode/trading-signals/commit/15dee1e92b4054089b3b1851f6b1d5f4ab8f335e))
- **@typedtrader/exchange:** drop the retired Pattern Day Trader warning ([#1366](https://github.com/bennycode/trading-signals/issues/1366)) ([535e938](https://github.com/bennycode/trading-signals/commit/535e938ab2b2f06099567f36e18d336443ef64c1))
- **@typedtrader/exchange:** include zero-volume candles when batching ([#1309](https://github.com/bennycode/trading-signals/issues/1309)) ([334baa7](https://github.com/bennycode/trading-signals/commit/334baa7fc9c6322b750d990b868378bd86af659d))
- **@typedtrader/exchange:** parse Alpaca cash accounts ([#1352](https://github.com/bennycode/trading-signals/issues/1352)) ([062fa10](https://github.com/bennycode/trading-signals/commit/062fa10997ef5bd49b4eeed9044fe3a04a260ac6))
- **@typedtrader/exchange:** read Alpaca market data from the regular hosts in paper mode ([#1374](https://github.com/bennycode/trading-signals/issues/1374)) ([304f340](https://github.com/bennycode/trading-signals/commit/304f340be2b582ec4fba4f06c68d0a66458a5b5e))
- **@typedtrader/exchange:** request split- and spin-off-adjusted stock bars ([#1424](https://github.com/bennycode/trading-signals/issues/1424)) ([0550403](https://github.com/bennycode/trading-signals/commit/05504034aef41ca4cd366f8d314ff02fdef81640))
- **@typedtrader/exchange:** return only finished candles from getRecentCandles ([#1415](https://github.com/bennycode/trading-signals/issues/1415)) ([06a2564](https://github.com/bennycode/trading-signals/commit/06a2564ac0c5868b6ee943c518f29143092aac83))
- **@typedtrader/exchange:** stop charging the crypto commission on stocks ([#1365](https://github.com/bennycode/trading-signals/issues/1365)) ([3cb4709](https://github.com/bennycode/trading-signals/commit/3cb4709660142fb328a43f314270e495b8411fa4))
- **@typedtrader/exchange:** stop sending "extendedHours" field for Trading212 on limit orders ([#1362](https://github.com/bennycode/trading-signals/issues/1362)) ([3dc3c5d](https://github.com/bennycode/trading-signals/commit/3dc3c5d9a555dd2cc4e69561122535e71c126bab))
- short indicator codes and missing configs in the CLI, IEX history on free Alpaca plans ([#1398](https://github.com/bennycode/trading-signals/issues/1398)) ([d654cb4](https://github.com/bennycode/trading-signals/commit/d654cb416dd44c7f07d1c053477e9b7b57fc7821))
- **trading-strategies:** call strategy init in BacktestExecutor ([#1373](https://github.com/bennycode/trading-signals/issues/1373)) ([752cc2b](https://github.com/bennycode/trading-signals/commit/752cc2b06b994ee27c4b341c06d51b8cf1f0e8bb))
- **trading-strategies:** track the position a fill actually delivered ([#1353](https://github.com/bennycode/trading-signals/issues/1353)) ([fc625a3](https://github.com/bennycode/trading-signals/commit/fc625a369546261dd4ef2c2af1b735e29cecaad4))

## [0.3.3](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.3.2...@typedtrader/exchange@0.3.3) (2026-08-08)

### Bug Fixes

- **@typedtrader/exchange:** send client order ids with order placements ([#1178](https://github.com/bennycode/trading-signals/issues/1178))

## [0.3.2](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.3.1...@typedtrader/exchange@0.3.2) (2026-08-02)

### Bug Fixes

- format lerna-generated changelogs via the version lifecycle ([#1268](https://github.com/bennycode/trading-signals/issues/1268))
- **trading-signals, trading-strategies, candles, exchange:** add repository metadata for npm provenance ([#1267](https://github.com/bennycode/trading-signals/issues/1267))

## [0.3.1](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.3.0...@typedtrader/exchange@0.3.1) (2026-08-02)

### Bug Fixes

- **exchange:** remove console noise and dotenv-defaults from consumer install ([#1240](https://github.com/bennycode/trading-signals/issues/1240))

## [0.3.0](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.2.5...@typedtrader/exchange@0.3.0) (2026-07-24)

### Features

- **@typedtrader/exchange:** Add trading session ([#965](https://github.com/bennycode/trading-signals/issues/965))
- **@typedtrader/exchange:** Extend Alpaca API ([#962](https://github.com/bennycode/trading-signals/issues/962))
- **@typedtrader/messaging:** Add live trading ([#993](https://github.com/bennycode/trading-signals/issues/993))
- **exchange, trading-strategies, messaging:** Add strategy onMessage event ([#1063](https://github.com/bennycode/trading-signals/issues/1063))
- **exchange, trading-strategies, messaging:** auto-remove strategy after kill switch exits ([#1056](https://github.com/bennycode/trading-signals/issues/1056))
- **exchange:** add isEarningsDay util backed by Finnhub ([#1055](https://github.com/bennycode/trading-signals/issues/1055))
- **exchange:** Add Trading212 broker integration ([#1073](https://github.com/bennycode/trading-signals/issues/1073))
- **exchange:** Enforce 1-minute candle type for strategies ([#1006](https://github.com/bennycode/trading-signals/issues/1006))
- **exchange:** strategy warm-up hook from historical candles ([#1124](https://github.com/bennycode/trading-signals/issues/1124))
- **messaging, trading-strategies, exchange, trading-signals-docs:** pino logging, ProtectedStrategy improvements, and docs schema reference ([#1050](https://github.com/bennycode/trading-signals/issues/1050))
- **messaging:** add /accountEdit command to update API credentials ([#1081](https://github.com/bennycode/trading-signals/issues/1081))
- **messaging:** Add account management ([#934](https://github.com/bennycode/trading-signals/issues/934))
- **messaging:** support Trading212 in /accountAdd via a referenced data source ([#1088](https://github.com/bennycode/trading-signals/issues/1088))
- **messenger:** Add /price ([#938](https://github.com/bennycode/trading-signals/issues/938))
- **messenger:** Add /watch command ([#939](https://github.com/bennycode/trading-signals/issues/939))
- **trading-signals-docs:** Add Backtesting ([#977](https://github.com/bennycode/trading-signals/issues/977))
- **trading-signals:** convert ESLint configs to native TypeScript ([#1195](https://github.com/bennycode/trading-signals/issues/1195))
- **trading-strategies, exchange, messaging:** add S&P 500 heatmap report ([#1049](https://github.com/bennycode/trading-signals/issues/1049))
- **trading-strategies, messaging:** Add Scalp Scanner ([#1035](https://github.com/bennycode/trading-signals/issues/1035))
- **trading-strategies:** Add MultiIndicatorConfluenceStrategy ([#972](https://github.com/bennycode/trading-signals/issues/972))

### Bug Fixes

- **exchange, messaging:** kill-switch race + stock precision + fill order ID ([#1060](https://github.com/bennycode/trading-signals/issues/1060))
- **exchange:** bound the Alpaca retry config ([#1082](https://github.com/bennycode/trading-signals/issues/1082))
- **exchange:** exit on market-data WebSocket close so orchestrator restarts ([#1071](https://github.com/bennycode/trading-signals/issues/1071))
- **exchange:** import node:assert in BrokerMock ([#1122](https://github.com/bennycode/trading-signals/issues/1122))
- **exchange:** remove Authorization headers from Axios errors ([#1080](https://github.com/bennycode/trading-signals/issues/1080))
- **exchange:** treat already-filled orders as successfully canceled ([#1079](https://github.com/bennycode/trading-signals/issues/1079))
- **exchange:** Update Alpaca's minimum Base size ([#1099](https://github.com/bennycode/trading-signals/issues/1099))
- **exchange:** verify Trading212 credentials against an authenticated endpoint ([#1179](https://github.com/bennycode/trading-signals/issues/1179))
- **messaging:** stop and alert the user on unrecoverable strategy errors ([#1100](https://github.com/bennycode/trading-signals/issues/1100))

## [0.2.5](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.2.4...@typedtrader/exchange@0.2.5) (2026-01-21)

**Note:** Version bump only for package @typedtrader/exchange

## [0.2.4](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.2.3...@typedtrader/exchange@0.2.4) (2025-12-31)

**Note:** Version bump only for package @typedtrader/exchange

## [0.2.3](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.2.2...@typedtrader/exchange@0.2.3) (2025-12-31)

### Bug Fixes

- Sync publication flow ([e5d27e9](https://github.com/bennycode/trading-signals/commit/e5d27e97f79cc677fb14caaad3e9352f61132374))

## [0.2.2](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.2.1...@typedtrader/exchange@0.2.2) (2025-12-31)

**Note:** Version bump only for package @typedtrader/exchange

## [0.2.1](https://github.com/bennycode/trading-signals/compare/@typedtrader/exchange@0.2.0...@typedtrader/exchange@0.2.1) (2025-12-31)

**Note:** Version bump only for package @typedtrader/exchange

# 0.2.0 (2025-12-31)

### Features

- **@typedtrader/exchange:** Add CandleBatcher ([#907](https://github.com/bennycode/trading-signals/issues/907)) ([712baff](https://github.com/bennycode/trading-signals/commit/712baff5bf622c211d03b727182669f073ceecdf))
- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))

# 0.1.0 (2025-12-31)

### Features

- **@typedtrader/exchange:** Add CandleBatcher ([#907](https://github.com/bennycode/trading-signals/issues/907)) ([712baff](https://github.com/bennycode/trading-signals/commit/712baff5bf622c211d03b727182669f073ceecdf))
- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))
