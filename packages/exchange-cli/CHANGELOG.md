# Change Log

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.2.1](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange-cli%400.2.0...%40typedtrader%2Fexchange-cli%400.2.1) (2026-12-31)

**Note:** Version bump only for package @typedtrader/exchange-cli

## [0.2.0](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange-cli%400.1.1...%40typedtrader%2Fexchange-cli%400.2.0) (2026-12-31)

### ⚠ BREAKING CHANGES

- **@typedtrader/exchange:** name Trading212 instruments by their market symbols ([#1542](https://github.com/bennycode/trading-signals/issues/1542))

### Features

- **@typedtrader/exchange:** add Interactive Brokers and a profitable-exit-price helper ([#1480](https://github.com/bennycode/trading-signals/issues/1480)) ([e668e52](https://github.com/bennycode/trading-signals/commit/e668e52c9a17011db0e25bec493ed14996ed3d6b))
- **@typedtrader/exchange:** look up the GICS sector fund of an S&P 500 member ([#1573](https://github.com/bennycode/trading-signals/issues/1573)) ([4c9829e](https://github.com/bennycode/trading-signals/commit/4c9829e164f3525d07bd89e51d03db5864331344))
- **@typedtrader/exchange:** move a resting stop through the broker ([#1513](https://github.com/bennycode/trading-signals/issues/1513)) ([688e860](https://github.com/bennycode/trading-signals/commit/688e860b390a2ce78996d2a568d4bb0b60ce4c7c))
- **@typedtrader/exchange:** name Trading212 instruments by their market symbols ([#1542](https://github.com/bennycode/trading-signals/issues/1542)) ([fbf2092](https://github.com/bennycode/trading-signals/commit/fbf2092e25d7cb5669d4b8beb235cefc3642bffd))
- **@typedtrader/exchange:** place stop orders on Trading212 and IBKR ([#1486](https://github.com/bennycode/trading-signals/issues/1486)) ([b92c127](https://github.com/bennycode/trading-signals/commit/b92c12737dc1da39b936b488d35b4c9678f32eda))
- **@typedtrader/exchange:** share broker actions between the CLI and the bot ([#1585](https://github.com/bennycode/trading-signals/issues/1585)) ([5857380](https://github.com/bennycode/trading-signals/commit/5857380ed78b9321ffa68f3fbaa5e8588cac209a))
- **@typedtrader/exchange:** simulate protective stop orders in the mock broker ([#1521](https://github.com/bennycode/trading-signals/issues/1521)) ([16dccf2](https://github.com/bennycode/trading-signals/commit/16dccf2e64ea2528ba4c24c35cfe3767d9fa59af))
- **trading-strategies:** score chart health out of 100 ([#1485](https://github.com/bennycode/trading-signals/issues/1485)) ([70a6fc4](https://github.com/bennycode/trading-signals/commit/70a6fc40558c0cb9cc3ee388433ac82c2854cfe0))
- **trading-strategies:** warm up AtrPercent on a whole candle series ([#1570](https://github.com/bennycode/trading-signals/issues/1570)) ([3ed5599](https://github.com/bennycode/trading-signals/commit/3ed5599dd9705932719dc446ec26690ecdfdfc5b))

### Bug Fixes

- **@typedtrader/exchange:** place a refused quantity again at the precision Trading212 names ([#1571](https://github.com/bennycode/trading-signals/issues/1571)) ([186f48c](https://github.com/bennycode/trading-signals/commit/186f48c49b0f1e9f7d604fdeed1a47bb41e97609))

## [0.1.1](https://github.com/bennycode/trading-signals/compare/%40typedtrader%2Fexchange-cli%400.1.0...%40typedtrader%2Fexchange-cli%400.1.1) (2026-11-22)

**Note:** Version bump only for package @typedtrader/exchange-cli

## 0.1.0 (2026-11-11)

### Features

- **@typedtrader/exchange-cli:** report the venue, tradability and fractions of an instrument ([#1363](https://github.com/bennycode/trading-signals/issues/1363)) ([157c6cd](https://github.com/bennycode/trading-signals/commit/157c6cd8983b49f8346181464fc1919e98a9c9b3))
- **trading-signals-cli:** add a CLI for the technical indicators ([#1361](https://github.com/bennycode/trading-signals/issues/1361)) ([05061cf](https://github.com/bennycode/trading-signals/commit/05061cf850f4d106e39b30a17dd7375701ee94b9))
