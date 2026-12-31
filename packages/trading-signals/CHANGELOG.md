# Change Log

All notable changes to this project will be documented in this file. See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [8.4.2](https://github.com/bennycode/trading-signals/compare/trading-signals%408.4.1...trading-signals%408.4.2) (2026-12-31)

### Bug Fixes

- **trading-signals:** account for %K slowing in the stochastic warm-up ([#1595](https://github.com/bennycode/trading-signals/issues/1595)) ([5641ca5](https://github.com/bennycode/trading-signals/commit/5641ca5c6edaa01f7cbbf6027409d554f6955cb0))
- **trading-signals:** keep readings of zero in StochasticRSI and AC ([#1593](https://github.com/bennycode/trading-signals/issues/1593)) ([5d26dcb](https://github.com/bennycode/trading-signals/commit/5d26dcb9d67d3d2cc067f57aab5e2d6425d31800))
- **trading-signals:** match indicator replacements to fresh replay ([#1560](https://github.com/bennycode/trading-signals/issues/1560)) ([84299e6](https://github.com/bennycode/trading-signals/commit/84299e61410cfa225485942e4bf78ecf5743f800))
- **trading-signals:** measure the ZigZag deviation against the last extreme ([#1605](https://github.com/bennycode/trading-signals/issues/1605)) ([1cf453b](https://github.com/bennycode/trading-signals/commit/1cf453b9d4a71c0b40f4110c5b428a77947b5183))
- **trading-signals:** only sum the last interval candles in REI ([#1594](https://github.com/bennycode/trading-signals/issues/1594)) ([c8285a1](https://github.com/bennycode/trading-signals/commit/c8285a12b20c716fd72b0c6670b43431e4a243b8))
- **trading-signals:** report the correct warm-up for AC, ADX, ADXR and CG ([#1596](https://github.com/bennycode/trading-signals/issues/1596)) ([43aac83](https://github.com/bennycode/trading-signals/commit/43aac83715e76e7a83883467c16124e544482a1f))
- **trading-signals:** return a single value as its median in getQuartile ([#1489](https://github.com/bennycode/trading-signals/issues/1489)) ([40d0d1c](https://github.com/bennycode/trading-signals/commit/40d0d1c678ec616edd88881f6b44498522763fee))
- **trading-signals:** sort the input in getMedian ([#1547](https://github.com/bennycode/trading-signals/issues/1547)) ([d070642](https://github.com/bennycode/trading-signals/commit/d070642d7e3086e5300f7393eb0067a6ba870bde))

## [8.4.1](https://github.com/bennycode/trading-signals/compare/trading-signals%408.4.0...trading-signals%408.4.1) (2026-11-22)

### Bug Fixes

- **trading-signals:** keep PMO measuring after a price of zero ([#1484](https://github.com/bennycode/trading-signals/issues/1484)) ([9f2fb48](https://github.com/bennycode/trading-signals/commit/9f2fb48c90563ccd6935bd8540548e3467b56fcc))
- **trading-signals:** return 0 from DX when candles are flat ([#1483](https://github.com/bennycode/trading-signals/issues/1483)) ([a1c1d43](https://github.com/bennycode/trading-signals/commit/a1c1d43bee32f2ace18063cee4f12604b4cefc57))

## [8.4.0](https://github.com/bennycode/trading-signals/compare/trading-signals%408.3.0...trading-signals%408.4.0) (2026-11-11)

### Features

- **trading-signals-cli:** add a CLI for the technical indicators ([#1361](https://github.com/bennycode/trading-signals/issues/1361)) ([05061cf](https://github.com/bennycode/trading-signals/commit/05061cf850f4d106e39b30a17dd7375701ee94b9))
- **trading-signals-docs:** move the trading knowledge to the website ([#1377](https://github.com/bennycode/trading-signals/issues/1377)) ([43f6425](https://github.com/bennycode/trading-signals/commit/43f642566163806bc78316a3a74305cc52e6b253))
- **trading-signals-docs:** replace the Next.js site with the Vocs site ([#1372](https://github.com/bennycode/trading-signals/issues/1372)) ([5c4329e](https://github.com/bennycode/trading-signals/commit/5c4329e14beab3656c6d5f77b5f4aca21fab1fd5))
- **trading-signals:** add a crossover signal to DMA ([#1370](https://github.com/bennycode/trading-signals/issues/1370)) ([eff3c11](https://github.com/bennycode/trading-signals/commit/eff3c11d4657884de63a28f4ad88fedcbeb88872))
- **trading-signals:** add a trend signal to all moving averages ([#1393](https://github.com/bennycode/trading-signals/issues/1393)) ([87fc7e4](https://github.com/bennycode/trading-signals/commit/87fc7e437a3840a89ed664c1985ec4ac8444587d))
- **trading-signals:** add signals to trend, channel and volume indicators ([#1394](https://github.com/bennycode/trading-signals/issues/1394)) ([4997c52](https://github.com/bennycode/trading-signals/commit/4997c524836af0a91666b5900c024db2821e4c90))
- **trading-signals:** add Z-Score indicator ([#1379](https://github.com/bennycode/trading-signals/issues/1379)) ([ddef5db](https://github.com/bennycode/trading-signals/commit/ddef5db517d32d759485a694ffbf8af5e2fcafe8))
- **trading-signals:** declare the input shape of every indicator ([#1364](https://github.com/bennycode/trading-signals/issues/1364)) ([5bd071c](https://github.com/bennycode/trading-signals/commit/5bd071cf5445a20c44b5cc980bdb91ec279302bf))

### Bug Fixes

- **trading-signals:** correct the PSAR clamp and reversal stop ([#1474](https://github.com/bennycode/trading-signals/issues/1474)) ([3f0b983](https://github.com/bennycode/trading-signals/commit/3f0b98370d4f0aaa768c45cef368253ff407a065))
- **trading-signals:** keep earlier candles when replacing an untraded candle ([#1473](https://github.com/bennycode/trading-signals/issues/1473)) ([74a7500](https://github.com/bennycode/trading-signals/commit/74a7500f69bf335b706f3a20c40a72234cd0387d))
- **trading-signals:** return 0 from CCI when prices are flat ([#1470](https://github.com/bennycode/trading-signals/issues/1470)) ([c3f91c4](https://github.com/bennycode/trading-signals/commit/c3f91c462df2cc3a72707f61b33ceecc17d7d6b5))

## [8.3.0](https://github.com/bennycode/trading-signals/compare/trading-signals@8.2.1...trading-signals@8.3.0) (2026-08-11)

### Features

- **trading-signals:** add Ichimoku Cloud, Keltner/Donchian Channels and Vortex Indicator ([#1286](https://github.com/bennycode/trading-signals/issues/1286))
- **trading-signals:** add nine oscillators (APO, BOP, COPPOCK, ERI, FI, FISHER, KST, KVO, TSI) ([#1285](https://github.com/bennycode/trading-signals/issues/1285))
- **trading-signals:** add six moving average variants (ALMA, FRAMA, T3, TRIMA, VIDYA, ZLEMA) ([#1284](https://github.com/bennycode/trading-signals/issues/1284))
- **trading-signals:** close the Cloud9Trader feature gap (PB, DPO, PGO, GAPO, PMO) ([#1298](https://github.com/bennycode/trading-signals/issues/1298))
- **trading-signals:** close the Highcharts indicator gap (Disparity Index) ([#1292](https://github.com/bennycode/trading-signals/issues/1292))
- **trading-signals:** close the indicatorts feature gap (8 indicators + KDJ %J line) ([#1290](https://github.com/bennycode/trading-signals/issues/1290))
- **trading-signals:** close the Jesse feature gap (9 indicators) ([#1293](https://github.com/bennycode/trading-signals/issues/1293))
- **trading-signals:** close the LEAN feature gap (10 indicators) ([#1294](https://github.com/bennycode/trading-signals/issues/1294))
- **trading-signals:** close the Pandas TA feature gap (8 indicators) ([#1295](https://github.com/bennycode/trading-signals/issues/1295))
- **trading-signals:** close the Stock Indicators .NET and StockSharp gaps (7 indicators) ([#1296](https://github.com/bennycode/trading-signals/issues/1296))
- **trading-signals:** expand the utility toolkit ([#1305](https://github.com/bennycode/trading-signals/issues/1305))
- **trading-signals:** finish the alternatives sourcing campaign (RWI, ADXR) ([#1297](https://github.com/bennycode/trading-signals/issues/1297))

### Bug Fixes

- **trading-signals:** LINREG one-bar-ahead forecast + RSI declared warm-up ([#1299](https://github.com/bennycode/trading-signals/issues/1299))
- **trading-signals:** re-seed EMA, RMA and WSMA when the seeding price is replaced ([#1287](https://github.com/bennycode/trading-signals/issues/1287))

## [8.2.1](https://github.com/bennycode/trading-signals/compare/trading-signals@8.2.0...trading-signals@8.2.1) (2026-08-08)

### Bug Fixes

- **trading-signals:** correct replace() across six indicators ([#1261](https://github.com/bennycode/trading-signals/issues/1261))

## [8.2.0](https://github.com/bennycode/trading-signals/compare/trading-signals@8.1.1...trading-signals@8.2.0) (2026-08-02)

### Features

- **trading-signals:** add getTypicalPrice helper ([#1270](https://github.com/bennycode/trading-signals/issues/1270))

## [8.1.1](https://github.com/bennycode/trading-signals/compare/trading-signals@8.1.0...trading-signals@8.1.1) (2026-08-02)

### Bug Fixes

- format lerna-generated changelogs via the version lifecycle ([#1268](https://github.com/bennycode/trading-signals/issues/1268))
- **trading-signals, trading-strategies, candles, exchange:** add repository metadata for npm provenance ([#1267](https://github.com/bennycode/trading-signals/issues/1267))

## [8.1.0](https://github.com/bennycode/trading-signals/compare/trading-signals@8.0.0...trading-signals@8.1.0) (2026-08-02)

### Features

- **trading-signals:** add SuperTrend indicator (SUPERTREND) ([#1238](https://github.com/bennycode/trading-signals/issues/1238))
- **trading-signals:** add Volatility Stop indicator (VSTOP) ([#1237](https://github.com/bennycode/trading-signals/issues/1237))

### Bug Fixes

- **trading-signals:** use correct comparand when replacing ROC values ([#1242](https://github.com/bennycode/trading-signals/issues/1242))

## [8.0.0](https://github.com/bennycode/trading-signals/compare/trading-signals@7.4.3...trading-signals@8.0.0) (2026-07-24)

### ⚠ BREAKING CHANGES

- **trading-signals:** configurable signal thresholds + named StochasticOscillator config (#1215)

### Features

- **exchange:** Add Trading212 broker integration ([#1073](https://github.com/bennycode/trading-signals/issues/1073))
- **messaging:** support Trading212 in /accountAdd via a referenced data source ([#1088](https://github.com/bennycode/trading-signals/issues/1088))
- **trading-signals, trading-signals-docs:** add percentage utilities and calculator-style docs ([#1087](https://github.com/bennycode/trading-signals/issues/1087))
- **trading-signals:** add Aroon indicator (AROON) ([#1212](https://github.com/bennycode/trading-signals/issues/1212))
- **trading-signals:** add Chaikin Oscillator (ADOSC) ([#1224](https://github.com/bennycode/trading-signals/issues/1224))
- **trading-signals:** add Chande Momentum Oscillator (CMO) ([#1218](https://github.com/bennycode/trading-signals/issues/1218))
- **trading-signals:** add Chandelier Exit (CE) ([#1226](https://github.com/bennycode/trading-signals/issues/1226))
- **trading-signals:** add Hull Moving Average (HMA) ([#1217](https://github.com/bennycode/trading-signals/issues/1217))
- **trading-signals:** add Kaufman's Adaptive Moving Average (KAMA) ([#1219](https://github.com/bennycode/trading-signals/issues/1219))
- **trading-signals:** add Money Flow Index (MFI) ([#1214](https://github.com/bennycode/trading-signals/issues/1214))
- **trading-signals:** add Normalized Average True Range (NATR) ([#1220](https://github.com/bennycode/trading-signals/issues/1220))
- **trading-signals:** add Percentage Price Oscillator (PPO) ([#1221](https://github.com/bennycode/trading-signals/issues/1221))
- **trading-signals:** Add signals for bands ([#961](https://github.com/bennycode/trading-signals/issues/961))
- **trading-signals:** add swing-point and stop-level indicators ([#1053](https://github.com/bennycode/trading-signals/issues/1053))
- **trading-signals:** add Triple Exponential Moving Average (TEMA) ([#1222](https://github.com/bennycode/trading-signals/issues/1222))
- **trading-signals:** add Triple Smoothed EMA Rate of Change (TRIX) ([#1223](https://github.com/bennycode/trading-signals/issues/1223))
- **trading-signals:** add Ultimate Oscillator (ULTOSC) ([#1216](https://github.com/bennycode/trading-signals/issues/1216))
- **trading-signals:** Add volume indicator category ([#1034](https://github.com/bennycode/trading-signals/issues/1034))
- **trading-signals:** configurable signal thresholds + named StochasticOscillator config ([#1215](https://github.com/bennycode/trading-signals/issues/1215))
- **trading-signals:** convert ESLint configs to native TypeScript ([#1195](https://github.com/bennycode/trading-signals/issues/1195))
- **trading-signals:** export MovingAverage base class ([#1123](https://github.com/bennycode/trading-signals/issues/1123))
- **trading-strategies, messaging:** Add Scalp Scanner ([#1035](https://github.com/bennycode/trading-signals/issues/1035))
- **trading-strategies:** Add MultiIndicatorConfluenceStrategy ([#972](https://github.com/bennycode/trading-signals/issues/972))

## [7.4.3](https://github.com/bennycode/trading-signals/compare/trading-signals@7.4.2...trading-signals@7.4.3) (2026-01-21)

### Bug Fixes

- **trading-signals:** Repair replace functionality for ROC ([#925](https://github.com/bennycode/trading-signals/issues/925)) ([1ee7b7c](https://github.com/bennycode/trading-signals/commit/1ee7b7cd8f830da20bc5b64bad48601ff72d0345))

## [7.4.2](https://github.com/bennycode/trading-signals/compare/trading-signals@7.4.1...trading-signals@7.4.2) (2025-12-31)

**Note:** Version bump only for package trading-signals

## [7.4.1](https://github.com/bennycode/trading-signals/compare/trading-signals@7.4.0...trading-signals@7.4.1) (2025-12-31)

**Note:** Version bump only for package trading-signals

# [7.4.0](https://github.com/bennycode/trading-signals/compare/trading-signals@7.2.0...trading-signals@7.4.0) (2025-12-31)

### Bug Fixes

- Relax preversion script ([4f5bfa0](https://github.com/bennycode/trading-signals/commit/4f5bfa0594b13fcb9489f65c33b9ef0d6170c0af))

### Features

- **@typedtrader/exchange:** Add CandleBatcher ([#907](https://github.com/bennycode/trading-signals/issues/907)) ([712baff](https://github.com/bennycode/trading-signals/commit/712baff5bf622c211d03b727182669f073ceecdf))
- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))

# [7.3.0](https://github.com/bennycode/trading-signals/compare/trading-signals@7.2.0...trading-signals@7.3.0) (2025-12-31)

### Bug Fixes

- Relax preversion script ([4f5bfa0](https://github.com/bennycode/trading-signals/commit/4f5bfa0594b13fcb9489f65c33b9ef0d6170c0af))

### Features

- **@typedtrader/exchange:** Add CandleBatcher ([#907](https://github.com/bennycode/trading-signals/issues/907)) ([712baff](https://github.com/bennycode/trading-signals/commit/712baff5bf622c211d03b727182669f073ceecdf))
- **exchange:** Add Alpaca support ([#913](https://github.com/bennycode/trading-signals/issues/913)) ([c9f49f1](https://github.com/bennycode/trading-signals/commit/c9f49f15b928a2750b75a96b9a2069924c52a206))

# [7.2.0](https://github.com/bennycode/trading-signals/compare/trading-signals@7.1.1...trading-signals@7.2.0) (2025-12-10)

### Features

- **MOM:** Add signaling ([#904](https://github.com/bennycode/trading-signals/issues/904)) ([6818395](https://github.com/bennycode/trading-signals/commit/6818395c96727c7837803acef3946f275de26de2))
- **trading-strategies:** Add Trading Strategies ([#906](https://github.com/bennycode/trading-signals/issues/906)) ([a2abe54](https://github.com/bennycode/trading-signals/commit/a2abe54961ba80af633483c236e4160a5c4e0e03))

## 7.1.1 (2025-12-02)

### Bug Fixes

- **trading-signals:** Repair broken image links ([801fec7](https://github.com/bennycode/trading-signals/commit/801fec7819d9196ee10db905a5816ee05056894a))

### 7.1.0 (2025-11-02)

##### Documentation Changes

- Update sample data ([c05ea370](https://github.com/bennycode/trading-signals/commit/c05ea37092a69f51bcb4bf882d49bee4736fcbcd))
- Add mobile navigation ([e8154ee3](https://github.com/bennycode/trading-signals/commit/e8154ee3576e3c88510779300e8547a95c75e027))
- Deploy site ([de2bb923](https://github.com/bennycode/trading-signals/commit/de2bb923deb76b55278967fed7f9884b4f168e3f))
- List features ([61283665](https://github.com/bennycode/trading-signals/commit/6128366597515a51348822504a552b7d08eaacff))
- Add GitHub Pages Action ([ba2697b8](https://github.com/bennycode/trading-signals/commit/ba2697b8cf8407a9fd08e6804eb8947b70558a15))
- Add documentation site ([#872](https://github.com/bennycode/trading-signals/pull/872)) ([786290d5](https://github.com/bennycode/trading-signals/commit/786290d57b96f885f54b316d7d3cc9573c2a2b57))

##### New Features

- **WILLR:** Add Williams %R indicator ([3ab4afc3](https://github.com/bennycode/trading-signals/commit/3ab4afc370355a53efd19fec652d281a7b04a2a2))

##### Refactors

- Upgrade Vitest ([#879](https://github.com/bennycode/trading-signals/pull/879)) ([9209957e](https://github.com/bennycode/trading-signals/commit/9209957e5c840ad163f6eafef4c09c928e9666c9))
- Move "docs" folder into root ([22bc2a29](https://github.com/bennycode/trading-signals/commit/22bc2a291bf3347a7cf53ecae89e293f55e70d21))
- Remove TypeDoc ([#863](https://github.com/bennycode/trading-signals/pull/863)) ([8a3671e6](https://github.com/bennycode/trading-signals/commit/8a3671e67ed933d8e8d97a31c1bbeda390074c87))

## 7.0.0 (2025-09-10)

##### Documentation Changes

- Link Highcharts Indicators ([be1eb547](https://github.com/bennycode/trading-signals/commit/be1eb547d8590e9b6eec08592e48802aba3b7011))

##### New Features

- Add weekday indicators ([#852](https://github.com/bennycode/trading-signals/pull/852)) ([31edaf39](https://github.com/bennycode/trading-signals/commit/31edaf39d43fc9f4aa34925a0c800d3eb0df091e))
- **util:** Add Grid calculations ([#853](https://github.com/bennycode/trading-signals/pull/853)) ([3959ae01](https://github.com/bennycode/trading-signals/commit/3959ae01ae40ab84e0127e909e6b7dd024e64cfc))

##### Refactors

- Categorize indicators ([#850](https://github.com/bennycode/trading-signals/pull/850)) ([b3c0b156](https://github.com/bennycode/trading-signals/commit/b3c0b156856ef8554b10b5360bcbdbf24f687f30))

#### 6.9.1 (2025-08-04)

### 6.9.0 (2025-08-04)

##### Documentation Changes

- Add alternatives ([b5d5665d](https://github.com/bennycode/trading-signals/commit/b5d5665d632fd4b26f2f180a3ae0e74f546d5c9f))
- Update indicator descriptions ([8427b997](https://github.com/bennycode/trading-signals/commit/8427b99703741f656a6b801711dd3af77a1b478d))

##### New Features

- Add ZigZag Indicator ([#840](https://github.com/bennycode/trading-signals/pull/840)) ([fefece2f](https://github.com/bennycode/trading-signals/commit/fefece2f2ac2dfd512faa962ba05acc128a32da8))
- **SMA15:** Implement Spencer's 15-Point Moving Average ([#808](https://github.com/bennycode/trading-signals/pull/808)) ([1b81d805](https://github.com/bennycode/trading-signals/commit/1b81d805236333c36443df67875d4eb3ea94d90e))
- **REI:**
  - Add faster REI implementation ([#818](https://github.com/bennycode/trading-signals/pull/818)) ([35422d2e](https://github.com/bennycode/trading-signals/commit/35422d2ef14e7375f89ccadf794425d851b52829))
  - Add Range Expansion Index (REI) indicator ([#806](https://github.com/bennycode/trading-signals/pull/806)) ([aef5cf5b](https://github.com/bennycode/trading-signals/commit/aef5cf5b6aae2298a627fe351bf3aaf56b4dbf13))

##### Bug Fixes

- **REI:** Update link from documentation ([e2245f74](https://github.com/bennycode/trading-signals/commit/e2245f740ea7c091fe13ac2b17cbad53299ad444))

### 6.8.0 (2025-05-20)

### 6.7.0 (2025-05-20)

##### New Features

- Add Volume Weighted Average Price (VWAP) ([#802](https://github.com/bennycode/trading-signals/pull/802)) ([2b5aa53b](https://github.com/bennycode/trading-signals/commit/2b5aa53b7d57c8a438a9c5e5f7515e4cb3c7b0f3))

#### 6.6.2 (2025-05-10)

##### Refactors

- Use tsx ([#801](https://github.com/bennycode/trading-signals/pull/801)) ([cad5a8cc](https://github.com/bennycode/trading-signals/commit/cad5a8cc68d0db84f609fcb32b0534aa2a8277da))

#### 6.6.1 (2025-05-04)

### 6.6.0 (2025-05-04)

##### New Features

- **IQR:** Add Interquartile Range (IQR) ([#800](https://github.com/bennycode/trading-signals/pull/800)) ([c6981f9f](https://github.com/bennycode/trading-signals/commit/c6981f9f89895cf4a9ac0b16ed5b2ff5092cd82c))

##### Refactors

- Update coverage pattern ([e5b46671](https://github.com/bennycode/trading-signals/commit/e5b46671fb90c73fd1022796df9907ff936623c1))

### 6.5.0 (2025-05-02)

##### New Features

- **TDS:** Add Tom Demark's Sequential Indicator ([#799](https://github.com/bennycode/trading-signals/pull/799)) ([6c65db46](https://github.com/bennycode/trading-signals/commit/6c65db46192e803394306450b0b0661629765cb3))

### 6.4.0 (2025-05-01)

##### New Features

- **PSAR:** Add Parabolic Stop and Reverse ([#780](https://github.com/bennycode/trading-signals/pull/780)) ([ee8d1450](https://github.com/bennycode/trading-signals/commit/ee8d1450664ec8d79a6ace84b6c4996ac64cf129))

##### Refactors

- **PSAR:** Align naming ([78bbabf4](https://github.com/bennycode/trading-signals/commit/78bbabf436a0354f40f4889762914119cd53d36b))
- Use import attributes ([8cf758f9](https://github.com/bennycode/trading-signals/commit/8cf758f905ad65c1d7652cfcb7ccb67648fb14d9))

### 6.3.0 (2025-04-23)

##### New Features

- **STOCH:** Add smoothing periods %K and %D ([#794](https://github.com/bennycode/trading-signals/pull/794)) ([8690a6a7](https://github.com/bennycode/trading-signals/commit/8690a6a7a70514192e19f891cc735dd85bb6a076))

### 6.2.0 (2025-02-25)

##### New Features

- **LINREG:** Add Linear Regression ([6ae426c3](https://github.com/bennycode/trading-signals/commit/6ae426c3e23e43dd022a03b3534d15f7cfbf5a5f))

##### Refactors

- **LINREG:** Expose Linear Regression ([4b701bfd](https://github.com/bennycode/trading-signals/commit/4b701bfd26cd4437819e1494cddd74ec8ecc72df))

### 6.1.0 (2025-02-20)

##### New Features

- **RMA:** Add Relative Moving Average ([#764](https://github.com/bennycode/trading-signals/pull/764)) ([cab30858](https://github.com/bennycode/trading-signals/commit/cab308589401565ea7561e7ad379e7d902bdf4b8))

##### Refactors

- **SMA:** Use average-calculating code ([fa3a57d9](https://github.com/bennycode/trading-signals/commit/fa3a57d91e94561a40e1926c77bad1a1cfa3388e))

#### 6.0.1 (2025-01-13)

##### Documentation Changes

- Add imports ([410723bf](https://github.com/bennycode/trading-signals/commit/410723bf773b84bb107529378f081f40546b6e4b))

##### Refactors

- Return values from multiple updates ([#751](https://github.com/bennycode/trading-signals/pull/751)) ([1be58d98](https://github.com/bennycode/trading-signals/commit/1be58d985bf276c24fe66b01b34e34eb6b930f47))

## 6.0.0 (2025-01-13)

##### Documentation Changes

- Use npm instead of yarn ([64ceebf5](https://github.com/bennycode/trading-signals/commit/64ceebf58380e4ae1489d06eb57c2ed76d47e6f2))

##### New Features

- Publish CJS and ESM versions ([#750](https://github.com/bennycode/trading-signals/pull/750)) ([37f9c295](https://github.com/bennycode/trading-signals/commit/37f9c295cb99474f69d40fcd30ae39576bc0dc66))
- **AC, CCI, MACD, StochasticRSI, ADX, WSMA:** Add replacing values ([#734](https://github.com/bennycode/trading-signals/pull/734)) ([5f280272](https://github.com/bennycode/trading-signals/commit/5f280272cb9480b49e7decd085ee6e44a88709bd))
- **util:** Calculate streaks ([#725](https://github.com/bennycode/trading-signals/pull/725)) ([0f807399](https://github.com/bennycode/trading-signals/commit/0f8073992abcd2676a0636fee858f5b656281ab7))
- **WMA:** Add WMA to moving average types ([#685](https://github.com/bennycode/trading-signals/pull/685)) ([a0bc5705](https://github.com/bennycode/trading-signals/commit/a0bc5705e9aa8a2b9e0fed9414ad9deb9694c287))

##### Bug Fixes

- Adjust release configs ([048ef425](https://github.com/bennycode/trading-signals/commit/048ef425b63ccc011db71b12b7d25db7d6000bcd))

##### Other Changes

- Remove "getFixedArray" ([#747](https://github.com/bennycode/trading-signals/pull/747)) ([cd290685](https://github.com/bennycode/trading-signals/commit/cd2906853b6c890d2a3ea6114d2f2034668e7c9a))
- Make "getResult" return null ([#746](https://github.com/bennycode/trading-signals/pull/746)) ([3f004b58](https://github.com/bennycode/trading-signals/commit/3f004b58a4460fae228d11e9cb08cd4726933818))
- Rename "getResult" to "getResultOrThrow" ([#745](https://github.com/bennycode/trading-signals/pull/745)) ([c022140a](https://github.com/bennycode/trading-signals/commit/c022140ac2ea8a0b30daa69042e73f1bb7d28a9b))

##### Refactors

- Limit array when pushing updates ([#748](https://github.com/bennycode/trading-signals/pull/748)) ([0c40dcf6](https://github.com/bennycode/trading-signals/commit/0c40dcf6e0979d12751bfca7da4dfdfd53c5d3b6))

#### 5.0.4 (2024-05-08)

##### New Features

- **WMA:** Add Weighted Moving Average (WMA) ([#677](https://github.com/bennycode/trading-signals/pull/677)) ([87bb0fbb](https://github.com/bennycode/trading-signals/commit/87bb0fbb5410c674c9ffc93058ab2616c920e1d9))

##### Bug Fixes

- **WMA:** Fix caching of highest and lowest result ([#684](https://github.com/bennycode/trading-signals/pull/684)) ([0a8ec39d](https://github.com/bennycode/trading-signals/commit/0a8ec39d8c72ee5069b4da186530cb794948bd67))

#### 5.0.3 (2024-05-08)

##### Documentation Changes

- Fix image link for GitHub Pages ([2afb42ba](https://github.com/bennycode/trading-signals/commit/2afb42bac5085cee7b1c7fee885e837030d81560))

##### New Features

- **MA,SMA,TR:** Expose "replace" function ([#678](https://github.com/bennycode/trading-signals/pull/678)) ([4a1f221d](https://github.com/bennycode/trading-signals/commit/4a1f221d12c1e2a8a1151693de705922027dbb27))

##### Bug Fixes

- **ATR,AO,CG,SMA,TR:** Fix caching of highest and lowest result ([#679](https://github.com/bennycode/trading-signals/pull/679)) ([bcb73a66](https://github.com/bennycode/trading-signals/commit/bcb73a661a60a052378455c11331250a4ba0a7ba))

#### 5.0.2 (2024-05-06)

##### Documentation Changes

- Add sponsoring ([3cf5348b](https://github.com/bennycode/trading-signals/commit/3cf5348be21af2e60505e66b1039ba971b880c89))

##### Bug Fixes

- Remove console logs in Indicator.ts ([#676](https://github.com/bennycode/trading-signals/pull/676)) ([1108a449](https://github.com/bennycode/trading-signals/commit/1108a4494775ac9b54330c9b4246cbcb170c9c1e))

#### 5.0.1 (2024-04-16)

##### Bug Fixes

- **TR:** Correct replace feature ([#666](https://github.com/bennycode/trading-signals/pull/666)) ([041cedad](https://github.com/bennycode/trading-signals/commit/041cedade55d454920a289b3626beb12223f4472))

## 5.0.0 (2024-04-05)

##### Documentation Changes

- Mention live-charting functionality ([03740200](https://github.com/bennycode/trading-signals/commit/03740200c79550e94df73db850aa4f8629332607))

##### New Features

- **AC,ADX,CG,DEMA,DMA,EMA,MACD,MAD,MOM,ROC,RSI,SMA,STOCH,TR,WSMA:** Allow replacing values ([#654](https://github.com/bennycode/trading-signals/pull/654)) ([4f95dfa0](https://github.com/bennycode/trading-signals/commit/4f95dfa0c75a292ef3c01b7f2658c48779473dc7))

## 4.0.0 (2023-10-31)

##### Documentation Changes

- updated CHANGELOG.md ([97d75d7d](https://github.com/bennycode/trading-signals/commit/97d75d7ddb5806a1031261d979a9ab6fb9206c63))
- Add logo ([#609](https://github.com/bennycode/trading-signals/pull/609)) ([44265522](https://github.com/bennycode/trading-signals/commit/44265522525bbbc865ad1d79b9679cc7c874ffa5))
- Describe ATR values ([5ef9ed36](https://github.com/bennycode/trading-signals/commit/5ef9ed36e47e382cd685a82d07bba7cb68c01525))

##### Other Changes

- Use default theme ([cfccd6e8](https://github.com/bennycode/trading-signals/commit/cfccd6e847fca052fdb33b1c89e58cf3a6d369e2))
- Update dependencies" ([3494cd85](https://github.com/bennycode/trading-signals/commit/3494cd8567863183c18c12bcfe9252af9ccbf6ba))

##### Refactors

- Switch to ESM ([#610](https://github.com/bennycode/trading-signals/pull/610)) ([7354a03d](https://github.com/bennycode/trading-signals/commit/7354a03d6611a7029e0d2135f262fa8bee6ec230))
- Switch from Jest to Vitest ([#608](https://github.com/bennycode/trading-signals/pull/608)) ([4984c9a4](https://github.com/bennycode/trading-signals/commit/4984c9a45ecd15b20c83f19e60ccc14fc30edd68))
- Replace yarn with npm ([#598](https://github.com/bennycode/trading-signals/pull/598)) ([7f758456](https://github.com/bennycode/trading-signals/commit/7f758456d0cac9550e24fe70d7cdf93132dc4f92))

#### 3.7.1 (2023-10-31)

##### Documentation Changes

- Add logo ([#609](https://github.com/bennycode/trading-signals/pull/609)) ([44265522](https://github.com/bennycode/trading-signals/commit/44265522525bbbc865ad1d79b9679cc7c874ffa5))
- Describe ATR values ([5ef9ed36](https://github.com/bennycode/trading-signals/commit/5ef9ed36e47e382cd685a82d07bba7cb68c01525))

##### Other Changes

- Use default theme ([cfccd6e8](https://github.com/bennycode/trading-signals/commit/cfccd6e847fca052fdb33b1c89e58cf3a6d369e2))
- Update dependencies" ([3494cd85](https://github.com/bennycode/trading-signals/commit/3494cd8567863183c18c12bcfe9252af9ccbf6ba))

##### Refactors

- Switch to ESM ([#610](https://github.com/bennycode/trading-signals/pull/610)) ([7354a03d](https://github.com/bennycode/trading-signals/commit/7354a03d6611a7029e0d2135f262fa8bee6ec230))
- Switch from Jest to Vitest ([#608](https://github.com/bennycode/trading-signals/pull/608)) ([4984c9a4](https://github.com/bennycode/trading-signals/commit/4984c9a45ecd15b20c83f19e60ccc14fc30edd68))
- Replace yarn with npm ([#598](https://github.com/bennycode/trading-signals/pull/598)) ([7f758456](https://github.com/bennycode/trading-signals/commit/7f758456d0cac9550e24fe70d7cdf93132dc4f92))

### 3.7.0 (2023-04-01)

##### Documentation Changes

- Describe how to use faster methods ([c2d914b1](https://github.com/bennycode/trading-signals/commit/c2d914b10ab79908516bbc74c70c239d91ae34ab))
- Show Stargazers ([dd1413ae](https://github.com/bennycode/trading-signals/commit/dd1413aebc0b306fc2b95e404d49ba5044d5ce7d))

##### New Features

- Re-export Big ([dc6008d0](https://github.com/bennycode/trading-signals/commit/dc6008d0d7db9e3184d3a7aff4c4b56887b30d85))
- **WSMA,MA:** Support multiple updates at once ([6eb875c4](https://github.com/bennycode/trading-signals/commit/6eb875c4d95acb4e04cb57aa9e91248cb58fd3b8))

##### Refactors

- Use @tstv/eslint-config ([6f4da152](https://github.com/bennycode/trading-signals/commit/6f4da152dbde2de8214771bc545a8705384078c4))
- Sort keys automatically ([1612904a](https://github.com/bennycode/trading-signals/commit/1612904ab06b753b87a1be669638643da81ed3a8))

#### 3.6.1 (2022-03-29)

##### Documentation Changes

- Generate API docs ([#435](https://github.com/bennycode/trading-signals/pull/435)) ([358b3e58](https://github.com/bennycode/trading-signals/commit/358b3e582190e1c8ada61f7ee3cc85d07afec294))
- Add contact details ([4c87ea7e](https://github.com/bennycode/trading-signals/commit/4c87ea7e263e2d91782d704cceba9754f78d3daa))
- Add ta4j ([0a3a54e1](https://github.com/bennycode/trading-signals/commit/0a3a54e1ab525b3260d8a43e74461d2d58a2a8b9))

### 3.6.0 (2022-01-03)

##### New Features

- **OBV:** Add On-Balance Volume (OBV) ([#394](https://github.com/bennycode/trading-signals/pull/394)) ([65b23140](https://github.com/bennycode/trading-signals/commit/65b23140c3d78a5da9d1dd8bd7945077475adbdd))

##### Refactors

- Sort supported technical indicators ([c2be2192](https://github.com/bennycode/trading-signals/commit/c2be21929a7e48d591f85ae2cf67ff0ae3c28828))

### 3.5.0 (2021-12-27)

##### New Features

- **STOCH:** Add faster implementation ([#386](https://github.com/bennycode/trading-signals/pull/386)) ([c6c38d25](https://github.com/bennycode/trading-signals/commit/c6c38d25d6e79a6d4c7e0885f556f2859b575b4d))
- **ROC:** Add faster implementation ([#385](https://github.com/bennycode/trading-signals/pull/385)) ([1064ebb8](https://github.com/bennycode/trading-signals/commit/1064ebb80d6eb87cd6c9c343efdee90c6af0ef4d))

##### Bug Fixes

- **ADX,BBW,STOCH:** Process zeros ([#387](https://github.com/bennycode/trading-signals/pull/387)) ([b478e79e](https://github.com/bennycode/trading-signals/commit/b478e79ee8f9ebe2f1550a78d00085aa4afef351))

##### Refactors

- **test:** Replace Jasmine with Jest ([#388](https://github.com/bennycode/trading-signals/pull/388)) ([d8d97408](https://github.com/bennycode/trading-signals/commit/d8d97408a8146a1b0d4bc27a29d65ecf1cdceefd))

### 3.4.0 (2021-12-27)

##### New Features

- **MACD:** Add faster implementation ([#384](https://github.com/bennycode/trading-signals/pull/384)) ([9d330d5d](https://github.com/bennycode/trading-signals/commit/9d330d5dd211b375f2dd8cb1b476297025912b30))

### 3.3.0 (2021-12-21)

##### New Features

- **BBANDS,BBW:** Add Bollinger Bands Width (BBW) ([#381](https://github.com/bennycode/trading-signals/pull/381)) ([e3516d40](https://github.com/bennycode/trading-signals/commit/e3516d4017492f179b5cefad157e6c0f4009ab1f))

##### Bug Fixes

- **STOCH,SMA,MAD,ABANDS:** Prevent division by zero mistakes ([#380](https://github.com/bennycode/trading-signals/pull/380)) ([6837b145](https://github.com/bennycode/trading-signals/commit/6837b145c89ea0ad80c9afee38a79f1bd5cea870))

#### 3.2.1 (2021-12-14)

##### New Features

- **DEMA:** Add faster implementation ([e26d546f](https://github.com/bennycode/trading-signals/commit/e26d546faf6aa90c3c42be9005646f5d9a50cf20))
- **CG:** Add faster implementation ([abd00a6d](https://github.com/bennycode/trading-signals/commit/abd00a6db0cf037013cb32dde55e3de44ab9427e))

##### Bug Fixes

- **RSI,STOCH:** Prevent division by zero errors ([#379](https://github.com/bennycode/trading-signals/pull/379)) ([265f6b04](https://github.com/bennycode/trading-signals/commit/265f6b04c228fb89a27b1b2ff1cc1fc472f627af))

### 3.2.0 (2021-12-06)

##### New Features

- **DMA:** Add faster implementation ([#375](https://github.com/bennycode/trading-signals/pull/375)) ([c8ddcbde](https://github.com/bennycode/trading-signals/commit/c8ddcbde59293f37247bb8092ddaa63bb7451cea))
- **ADX,DX:** Add faster implementation ([#374](https://github.com/bennycode/trading-signals/pull/374)) ([575c4d4b](https://github.com/bennycode/trading-signals/commit/575c4d4ba7c1b0f413c86052918213d24d29bba4))
- **AC,AO,MOM:** Add faster implementation ([#373](https://github.com/bennycode/trading-signals/pull/373)) ([c821c64b](https://github.com/bennycode/trading-signals/commit/c821c64b63c078e29d28f92d206006a2aa5aeacd))
- **ABANDS:** Add faster implementation ([#372](https://github.com/bennycode/trading-signals/pull/372)) ([74841cbc](https://github.com/bennycode/trading-signals/commit/74841cbc9e6fbb5fef66bf218899c8e4d0514f34))

##### Refactors

- Run faster implementation after original implementation ([1583ed54](https://github.com/bennycode/trading-signals/commit/1583ed549f760b2be0acbea114431ae1a7c028b2))

### 3.1.0 (2021-11-29)

##### New Features

- **STOCHRSI:** Add Stochastic RSI ([#370](https://github.com/bennycode/trading-signals/pull/370)) ([ebc4964c](https://github.com/bennycode/trading-signals/commit/ebc4964c02e4672dc9fb06fa68387c508a097445))
- **BBANDS:** Return values on update ([e3a96c80](https://github.com/bennycode/trading-signals/commit/e3a96c8078c010bda4c1a7c00bf9e1fc0a04b7ec))
- **MAD:** Return values on update ([77e6c36a](https://github.com/bennycode/trading-signals/commit/77e6c36ae1905e718d515cc3a1d93b393d2d2e7f))

## 3.0.0 (2021-11-19)

##### Documentation Changes

- Use reference-style link definition ([#360](https://github.com/bennycode/trading-signals/pull/360)) ([74aa0133](https://github.com/bennycode/trading-signals/commit/74aa0133aba2820bd055839550f6a9233b55f3c7))

##### New Features

- **ATR,WSMA:** Add faster implementations ([#367](https://github.com/bennycode/trading-signals/pull/367)) ([65823cbf](https://github.com/bennycode/trading-signals/commit/65823cbf9ac6677564a580bc0c022c6e0461b416))
- **DX:** Add Directional Movement Index (DX) ([#365](https://github.com/bennycode/trading-signals/pull/365)) ([2c51d7c0](https://github.com/bennycode/trading-signals/commit/2c51d7c0fc35ce3342414b4130edb64d4652e693))
- **TR:** Add True Range (TR) implementation ([#361](https://github.com/bennycode/trading-signals/pull/361)) ([9c4a6d02](https://github.com/bennycode/trading-signals/commit/9c4a6d02bcecdde6dbe5b568c6ec547512164364))

##### Refactors

- **ADX:** Return direct result and +DI & -DI only via getters ([#368](https://github.com/bennycode/trading-signals/pull/368)) ([2c0818fe](https://github.com/bennycode/trading-signals/commit/2c0818fee37038836f8cfc979a791359d7a6f8bd))
- **SMMA,WSMA:** Replaced SMMA with WSMA ([#362](https://github.com/bennycode/trading-signals/pull/362)) ([80a0f2c4](https://github.com/bennycode/trading-signals/commit/80a0f2c4f736cab79d1ee10f8ffe22f03eb7be63))
- Remove "isStable" override ([77901cfb](https://github.com/bennycode/trading-signals/commit/77901cfb07ba1cc96fc39421791359fdb7aeb1e1))

### 2.5.0 (2021-11-12)

##### Documentation Changes

- Map mean to average ([2ef901cc](https://github.com/bennycode/trading-signals/commit/2ef901cc06dbb659f54986f5cda3a3ab2863c480))

##### New Features

- **CCI:** Add faster CCI implementation ([#356](https://github.com/bennycode/trading-signals/pull/356)) ([f90e95b6](https://github.com/bennycode/trading-signals/commit/f90e95b69dd207eb6bc0c43e67c804fabb7a6677))
- **CCI,MAD:** Add Commodity Channel Index (CCI) & Mean Absolute Deviation (MAD) ([#355](https://github.com/bennycode/trading-signals/pull/355)) ([754398f3](https://github.com/bennycode/trading-signals/commit/754398f3f94d364d138a84d955602add83ecea5b))

#### 2.4.1 (2021-11-07)

##### Documentation Changes

- Describe faster implementations ([#354](https://github.com/bennycode/trading-signals/pull/354)) ([a61afe61](https://github.com/bennycode/trading-signals/commit/a61afe61be50f9adc443eaf6011e550dba168a9d))

##### New Features

- **ci:** Automatically add GitHub labels to PRs ([#349](https://github.com/bennycode/trading-signals/pull/349)) ([35c976d3](https://github.com/bennycode/trading-signals/commit/35c976d39b557cfdba50ce076ac9a576eb6ecaf6))
- **EMA:** Add faster EMA implementation ([#348](https://github.com/bennycode/trading-signals/pull/348)) ([98d8ad72](https://github.com/bennycode/trading-signals/commit/98d8ad72587e4aafda29f5f36fb3118bdc62cc36))

##### Refactors

- Simplify indicator interfaces ([#351](https://github.com/bennycode/trading-signals/pull/351)) ([992eeefe](https://github.com/bennycode/trading-signals/commit/992eeefeb36817341e4ec75519783dd09892fcd6))

### 2.4.0 (2021-10-24)

##### Documentation Changes

- Explain `update` & `getResult` ([f2a0e745](https://github.com/bennycode/trading-signals/commit/f2a0e745f5ba4aba7f60d027ec7a7d44019c8478))

##### New Features

- **BBANDS:** Add faster Bollinger Bands implementation based on numbers ([#338](https://github.com/bennycode/trading-signals/pull/338)) ([d262dad4](https://github.com/bennycode/trading-signals/commit/d262dad415644394c5e738503c6885569d12cd3a))
- Add Standard Deviation ([#337](https://github.com/bennycode/trading-signals/pull/337)) ([b89dbcdc](https://github.com/bennycode/trading-signals/commit/b89dbcdccf1df46086f358345bcd0182e4aef0e9))
- **util:** Add faster average implementation based on numbers ([2029f1c3](https://github.com/bennycode/trading-signals/commit/2029f1c3ec72831de9a8578e3e23d0143d167168))
- **SMA:** Add faster SMA implementation based on numbers ([#336](https://github.com/bennycode/trading-signals/pull/336)) ([ea918088](https://github.com/bennycode/trading-signals/commit/ea918088894850b64bde8221581a5587d97c6a3b))

##### Other Changes

- bennycode/trading-signals into main ([c8120128](https://github.com/bennycode/trading-signals/commit/c8120128ac93ff74ea7075aefe183c749b7a92da))

##### Refactors

- **util:** Change faster prefix ([d4894377](https://github.com/bennycode/trading-signals/commit/d4894377832726c94add3b6a5e6364f77f6b9fad))
- **SMA:**
  - Export FasterSMA from SMA directory ([cfe98337](https://github.com/bennycode/trading-signals/commit/cfe983372e1155dfd652b1951705b728de00cc38))
  - Re-use static `getResultFromBatch` method ([89e08a6a](https://github.com/bennycode/trading-signals/commit/89e08a6a9a0cc699951122dca7285c2a2da98402))
- **EMA:** Calculate weight factor only once ([80b368f1](https://github.com/bennycode/trading-signals/commit/80b368f19b030c6823159cc5062d109bae5ce478))

### 2.3.0 (2021-09-05)

##### Documentation Changes

- Specify technical indicator types ([#316](https://github.com/bennycode/trading-signals/pull/316)) ([edff17ef](https://github.com/bennycode/trading-signals/commit/edff17ef6db556565635b0c6e324fc1dde1399ea))
- Add Technical Analysis Library using Pandas ([7cf77846](https://github.com/bennycode/trading-signals/commit/7cf7784610378c2c5e68815d41312d99cefe0330))
- Add Technical Analysis Library using Pandas ([26baa759](https://github.com/bennycode/trading-signals/commit/26baa75960b8d44191df75aacdb0390f4a5d9b1f))

##### New Features

- **STOCH:** Add Stochastic Oscillator ([#314](https://github.com/bennycode/trading-signals/pull/314)) ([6d13ca6a](https://github.com/bennycode/trading-signals/commit/6d13ca6a6702d21cf7837fa9e919759c2da504dd))
- **WSMA:** Add Wilder's Smoothed Moving Average (WSMA) ([#313](https://github.com/bennycode/trading-signals/pull/313)) ([a9a94343](https://github.com/bennycode/trading-signals/commit/a9a943439f66c643adc7a83b2f94a5505d07a7ad))
- **ADX,ATR,RSI:** Add option to use EMA or SMA for smoothing results ([#312](https://github.com/bennycode/trading-signals/pull/312)) ([c75f34e7](https://github.com/bennycode/trading-signals/commit/c75f34e7673d7462e4de1c58d92a8e524593269a))

##### Refactors

- **ADX,ATR,STOCH:** Share high low close type ([e3d677f5](https://github.com/bennycode/trading-signals/commit/e3d677f527c6eaeadbcb2f6626402484ca74b43c))
- **ABANDS,BBANDS:** Reorganize source code files ([300b4413](https://github.com/bennycode/trading-signals/commit/300b441382bf71e5eaf9bcfb5245960ac1c5dc67))

### 2.2.0 (2021-08-29)

##### New Features

- Export `SimpleIndicator` & `Indicator` interface ([2e7e5447](https://github.com/bennycode/trading-signals/commit/2e7e5447125376c93b0a81c2d546b5f1debe1879))

### 2.1.0 (2021-08-28)

##### New Features

- **EMA,DEMA,MACD:** Don't emit values before minimum amount of data is received ([#308](https://github.com/bennycode/trading-signals/pull/308)) ([9074514c](https://github.com/bennycode/trading-signals/commit/9074514ce9d7e40b8d772817255ddff5aed40d0c))

##### Refactors

- Mark overridden functions ([ad94144b](https://github.com/bennycode/trading-signals/commit/ad94144bf5c07fc1a9123cac5eac7a35ac12437b))

#### 2.0.1 (2021-08-28)

##### New Features

- **util:** Export utilities ([bb59af17](https://github.com/bennycode/trading-signals/commit/bb59af17e9443a3b089eb777e7467a1ff31a4465))

##### Bug Fixes

- **SMMA,RSI,ATR,ADX:** Don't cache more prices than necessary to fill the interval ([#307](https://github.com/bennycode/trading-signals/pull/307)) ([2bb0a638](https://github.com/bennycode/trading-signals/commit/2bb0a638e84ea605526d9314f8887609e486f7eb))

## 2.0.0 (2021-08-15)

##### New Features

- **AC,AO,ATR,CG,DEMA,EMA,MOM,ROC,RSI,SMA,SMMA:** Save highest & lowest values for all simple indicators ([#295](https://github.com/bennycode/trading-signals/pull/295)) ([7c6433be](https://github.com/bennycode/trading-signals/commit/7c6433be075994d2b21fb9f02ae462bf257d825e))

#### 1.10.2 (2021-08-12)

##### New Features

- **AC,AO:** Directly return result on update ([1ea3efe4](https://github.com/bennycode/trading-signals/commit/1ea3efe45d29a0fc3ea6c3791127185c85d89e29))

#### 1.10.1 (2021-08-05)

##### Refactors

- **AC,AO:** Expose internal indicators ([71273704](https://github.com/bennycode/trading-signals/commit/71273704fcd878a2a82c3346c9ee5e3a541c0390))

### 1.10.0 (2021-08-05)

##### New Features

- Add Momentum to Accelerator Oscillator ([#290](https://github.com/bennycode/trading-signals/pull/290)) ([ae9bc24e](https://github.com/bennycode/trading-signals/commit/ae9bc24eb318e0bdad7c64c1d54a5ca28e0885c7))
- Add Momentum (MOM) ([#289](https://github.com/bennycode/trading-signals/pull/289)) ([eea7899f](https://github.com/bennycode/trading-signals/commit/eea7899ff9eb78b2b7a70fd068570ff0f0bcc331))
- Add Accelerator Oscillator (AC) ([#288](https://github.com/bennycode/trading-signals/pull/288)) ([2fd93c20](https://github.com/bennycode/trading-signals/commit/2fd93c204454c6051371799ea759fe573b50d9b1))

##### Refactors

- **util:** Export `getAverage` separately ([6f4a1c58](https://github.com/bennycode/trading-signals/commit/6f4a1c58d63d34b51cd41967f75dd8bf416ae962))

### 1.9.0 (2021-08-04)

##### New Features

- Add Awesome Oscillator (AO) ([#287](https://github.com/bennycode/trading-signals/pull/287)) ([2dcba835](https://github.com/bennycode/trading-signals/commit/2dcba835b4f873848cefc034cab3e21348c51046))

### 1.8.0 (2021-07-20)

### 1.7.0 (2021-06-11)

##### New Features

- **ADX:** Return directional indicators (+DI & -DI) ([458466fe](https://github.com/bennycode/trading-signals/commit/458466fe51109c5bd9742e51da6b1bf6abd419e9))

#### 1.6.1 (2021-04-17)

##### Bug Fixes

- **macd:** Ensure MACD histogram compatibility with Tulip Indicators ([#219](https://github.com/bennycode/trading-signals/pull/219)) ([3e27d4e9](https://github.com/bennycode/trading-signals/commit/3e27d4e9caf2f8d4a43851158f57527439ae2f09))

### 1.6.0 (2021-02-16)

##### New Features

- Add Center of Gravity (CG) oscillator ([#185](https://github.com/bennycode/trading-signals/pull/185)) ([f5aa6137](https://github.com/bennycode/trading-signals/commit/f5aa6137b8d2186443c2e4ea9e77661fc9e2b7e8))
- **ADX:** Make interval public ([81351743](https://github.com/bennycode/trading-signals/commit/813517436ed8845769f097ef5ed55af651d84093))

#### 1.5.1 (2021-02-08)

### 1.5.0 (2021-02-08)

##### New Features

- Expose read-only intervals ([f849a8c5](https://github.com/bennycode/trading-signals/commit/f849a8c5c01f1f2c25833b9425040f8b52e2dffd))

### 1.4.0 (2021-02-06)

##### New Features

- Add Acceleration Bands (ABANDS) indicator ([#175](https://github.com/bennycode/trading-signals/pull/175)) ([67d1d881](https://github.com/bennycode/trading-signals/commit/67d1d8813cae2a9d6ea9b92926cc9114cc0d50b4))

### 1.3.0 (2021-01-31)

##### Bug Fixes

- Align MACD results with Tulip Indicators ([#171](https://github.com/bennycode/trading-signals/pull/171)) ([5923be10](https://github.com/bennycode/trading-signals/commit/5923be1078fb2c4964785d36fdf1d26096c19ac6))

#### 1.2.1 (2020-12-09)

##### Bug Fixes

- Check long interval when using moving average crossover with EMA ([#142](https://github.com/bennycode/trading-signals/pull/142)) ([4c218a9e](https://github.com/bennycode/trading-signals/commit/4c218a9e467dca41dd3579ed30ab55bbb2765f6e))

### 1.2.0 (2020-11-05)

##### New Features

- Add option to use EMA for DMA calculation ([#116](https://github.com/bennycode/trading-signals/pull/116)) ([90323796](https://github.com/bennycode/trading-signals/commit/90323796cc94604b6a84b5deb9f620d9e0d4b33b))

#### 1.1.1 (2020-09-06)

### 1.1.0 (2020-09-04)

##### New Features

- Add option to use EMA for RSI calculation ([#70](https://github.com/bennycode/trading-signals/pull/70)) ([33b7b750](https://github.com/bennycode/trading-signals/commit/33b7b750c387926fa551b6ee86fc2fe64b29360e))

#### 1.0.1 (2020-06-15)

## 1.0.0 (2020-06-03)

##### New Features

- Add Average Directional Index (ADX) indicator ([#14](https://github.com/bennycode/trading-signals/pull/14)) ([1a21d531](https://github.com/bennycode/trading-signals/commit/1a21d531519d4a5c61d0eb51ab89651319b412f4))
- Add `isStable` to DMA indicator ([5f1f9dcb](https://github.com/bennycode/trading-signals/commit/5f1f9dcb30f2e4238d54db5f542c8534c9a66294))

### 0.4.0 (2020-06-01)

##### New Features

- Add Average True Range (ATR) indicator ([#13](https://github.com/bennycode/trading-signals/pull/13)) ([e6f88ea8](https://github.com/bennycode/trading-signals/commit/e6f88ea8f3d39d3679b57dff842b4f35c01c9749))

### 0.2.0 (2020-06-01)

### 0.1.0 (2020-05-31)

##### New Features

- Add Moving Average Convergence Divergence (MACD) indicator ([#7](https://github.com/bennycode/trading-signals/pull/7)) ([38a645de](https://github.com/bennycode/trading-signals/commit/38a645de45db1fb2e072c4dfb9df9a124600ef9a))

#### 0.0.5 (2020-05-30)

##### New Features

- Add Rate-of-Change (ROC) indicator ([#4](https://github.com/bennycode/trading-signals/pull/4)) ([f02b5efe](https://github.com/bennycode/trading-signals/commit/f02b5efe061220fa73c1300c6fd88ede4b0e211c))

#### 0.0.4 (2020-05-30)

##### New Features

- Add Relative Strength Index (RSI) ([#3](https://github.com/bennycode/trading-signals/pull/3)) ([f49f897c](https://github.com/bennycode/trading-signals/commit/f49f897cd3ce718b7ab17c4777e8d47d82219c4d))
- Accept input of type number, string & Big ([13aaa996](https://github.com/bennycode/trading-signals/commit/13aaa9965ba51a21d91da055e4e379d900f19dff))

#### 0.0.2 (2020-05-28)

##### Other Changes

- SMA & EMA ([#1](https://github.com/bennycode/trading-signals/pull/1)) ([820842d6](https://github.com/bennycode/trading-signals/commit/820842d62d5bbe20991b0c2742f6f9d7aafff66d))

#### 0.0.1 (2020-05-28)

#### 0.0.2 (2020-05-28)

#### 0.0.1 (2020-05-28)

##### Other Changes

- SMA & EMA ([#1](https://github.com/bennycode/trading-signals/pull/1)) ([820842d6](https://github.com/bennycode/trading-signals/commit/820842d62d5bbe20991b0c2742f6f9d7aafff66d))

#### 0.0.1 (2020-05-28)

##### Other Changes

- SMA & EMA ([#1](https://github.com/bennycode/trading-signals/pull/1)) ([820842d6](https://github.com/bennycode/trading-signals/commit/820842d62d5bbe20991b0c2742f6f9d7aafff66d))
