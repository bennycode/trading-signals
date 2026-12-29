/// <reference types="node" preserve="true" />

export * from './account/index.js';
export * from './strategy-atr-trail/index.js';
export * from './strategy-momentum-portfolio/index.js';
export {
  createAccountStrategy,
  getAccountStrategyNames,
  isAccountStrategy,
  type HostedAccountStrategy,
} from './strategy/AccountStrategyRegistry.js';
export * from './backtest/index.js';
export * from './optimize/index.js';
export * from './engine/index.js';
export * from './strategy/index.js';
export * from './trader/index.js';
export {BuyOnce, BuyOnceSchema, type BuyOnceConfig} from './strategy-buy-once/buyOnce.js';
export {
  BuyBelowSellAbove,
  BuyBelowSellAboveSchema,
  type BuyBelowSellAboveConfig,
} from './strategy-buy-below-sell-above/buyBelowSellAbove.js';
export {CoinFlip, CoinFlipSchema, type CoinFlipConfig} from './strategy-coin-flip/coinFlip.js';
export {
  MultiIndicatorConfluence,
  MultiIndicatorConfluenceSchema,
  type MultiIndicatorConfluenceConfig,
} from './strategy-multi-indicator-confluence/multiIndicatorConfluence.js';
export {Scalp, ScalpSchema, type ScalpConfig} from './strategy-scalp/scalp.js';
export {SmaCrossover} from './strategy-sma-crossover/smaCrossover.js';
export {SmaCrossoverSchema, type SmaCrossoverConfig} from './strategy-sma-crossover/smaCrossoverSchema.js';
export {MeanReversion, MeanReversionSchema, type MeanReversionConfig} from './strategy-mean-reversion/meanReversion.js';
export {NoopStrategy, NoopSchema, type NoopConfig} from './strategy-noop/NoopStrategy.js';
export {TrailingStop, TrailingStopSchema, type TrailingStopConfig} from './strategy-trailing-stop/trailingStop.js';
export {Protected, ProtectedSchema, type ProtectedConfig} from './strategy-protected/protected.js';
export {suggestScalpOffset} from './strategy-scalp/suggestScalpOffset.js';
export {atrTrailStop, percentTrailStop, trailStop, type TrailStopOptions} from './util/trailStop.js';
export {BatchedIndicator} from './util/BatchedIndicator.js';
export {positiveNumberString, timeframeString} from './util/validators.js';
export {TrendFilter} from './util/TrendFilter.js';
export {AtrPercent, atrToPercent} from './util/AtrPercent.js';
export {
  ATR_TRAIL_BANDS,
  DEFAULT_ATR_TRAIL_MULTIPLE,
  atrMultipleToPercent,
  classifyAtrMultiple,
  percentToAtrMultiple,
  type AtrRoomVerdict,
} from './util/atrUnits.js';
export {MarketRegimeFilter, type MarketRegimeOptions} from './util/MarketRegimeFilter.js';
export {ChartHealth} from './util/ChartHealth.js';
export {type ChartHealthOptions} from './util/ChartHealthOptions.js';
export {classifyChartHealth} from './util/healthVerdict.js';
export {
  type HealthReport,
  type WeaknessCategory,
  type WeaknessCheck,
  type WeaknessCheckName,
  type WeaknessMeasure,
  type WeaknessVerdict,
} from './util/HealthReport.js';
export * from './report/index.js';
export {
  SP500HeatmapReport,
  SP500HeatmapSchema,
  type SP500HeatmapConfig,
} from './report-sp500-heatmap/SP500HeatmapReport.js';
export {
  SP500MomentumReport,
  SP500MomentumSchema,
  type SP500MomentumConfig,
} from './report-sp500-momentum/SP500MomentumReport.js';
export {hashMomentumRanking} from './report-sp500-momentum/momentumRanks.js';
export {
  ScalpScannerReport,
  ScalpScannerSchema,
  type ScalpScannerConfig,
} from './report-scalp-scanner/ScalpScannerReport.js';
