# Change Log

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.3.1](https://github.com/bennycode/trading-signals/compare/trading-signals-docs%400.3.0...trading-signals-docs%400.3.1) (2026-12-31)

**Note:** Version bump only for package trading-signals-docs

## [0.3.0](https://github.com/bennycode/trading-signals/compare/trading-signals-docs%400.2.0...trading-signals-docs%400.3.0) (2026-12-31)

### ⚠ BREAKING CHANGES

- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539))

### Features

- **@typedtrader/exchange:** add Interactive Brokers and a profitable-exit-price helper ([#1480](https://github.com/bennycode/trading-signals/issues/1480)) ([e668e52](https://github.com/bennycode/trading-signals/commit/e668e52c9a17011db0e25bec493ed14996ed3d6b))
- **trading-signals-docs:** annotate the site for coding agents in development ([#1619](https://github.com/bennycode/trading-signals/issues/1619)) ([101286d](https://github.com/bennycode/trading-signals/commit/101286da62631efe8412e12d1b3a90595afbbdaf))

### Bug Fixes

- **trading-signals:** report the correct warm-up for AC, ADX, ADXR and CG ([#1596](https://github.com/bennycode/trading-signals/issues/1596)) ([43aac83](https://github.com/bennycode/trading-signals/commit/43aac83715e76e7a83883467c16124e544482a1f))
- **trading-signals:** sort the input in getMedian ([#1547](https://github.com/bennycode/trading-signals/issues/1547)) ([d070642](https://github.com/bennycode/trading-signals/commit/d070642d7e3086e5300f7393eb0067a6ba870bde))
- **trading-strategies:** cover fees in the Scalp sell price ([#1604](https://github.com/bennycode/trading-signals/issues/1604)) ([8252f06](https://github.com/bennycode/trading-signals/commit/8252f068b84bfde4befac8d6ace485676b4e6866))

### Code Refactoring

- **trading-strategies:** remove TradingSession and the interval trigger ([#1539](https://github.com/bennycode/trading-signals/issues/1539)) ([bcc955d](https://github.com/bennycode/trading-signals/commit/bcc955d637bcd3b378183b9f869226c799c38ff2))

## [0.2.0](https://github.com/bennycode/trading-signals/compare/trading-signals-docs%400.1.0...trading-signals-docs%400.2.0) (2026-11-22)

### Features

- **trading-strategies:** define strategies as rules instead of class hierarchies ([#1479](https://github.com/bennycode/trading-signals/issues/1479)) ([589a4fc](https://github.com/bennycode/trading-signals/commit/589a4fcfafd6182d0c21fb8fdbb57850f5c5e60a))

## [0.1.0](https://github.com/bennycode/trading-signals/compare/trading-signals-docs%402.2.0...trading-signals-docs%400.1.0) (2026-11-11)

### Features

- **trading-signals-docs:** move the trading knowledge to the website ([#1377](https://github.com/bennycode/trading-signals/issues/1377)) ([43f6425](https://github.com/bennycode/trading-signals/commit/43f642566163806bc78316a3a74305cc52e6b253))
- **trading-signals-docs:** replace the Next.js site with the Vocs site ([#1372](https://github.com/bennycode/trading-signals/issues/1372)) ([5c4329e](https://github.com/bennycode/trading-signals/commit/5c4329e14beab3656c6d5f77b5f4aca21fab1fd5))
- **trading-signals:** add Z-Score indicator ([#1379](https://github.com/bennycode/trading-signals/issues/1379)) ([ddef5db](https://github.com/bennycode/trading-signals/commit/ddef5db517d32d759485a694ffbf8af5e2fcafe8))
- **trading-strategies:** add BatchedIndicator to run indicators on a larger timeframe ([#1414](https://github.com/bennycode/trading-signals/issues/1414)) ([e94bf7d](https://github.com/bennycode/trading-signals/commit/e94bf7dfceb12e87c70e72f506c93e6caf12f56d))

### Bug Fixes

- **trading-signals-docs:** restore mermaid diagrams ([#1401](https://github.com/bennycode/trading-signals/issues/1401)) ([fceda92](https://github.com/bennycode/trading-signals/commit/fceda928e0072dd7f87b156a8e712b31238affdc))
