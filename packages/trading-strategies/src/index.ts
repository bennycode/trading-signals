export * from './backtest/index.js';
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
export {SmaCrossover, SmaCrossoverSchema, type SmaCrossoverConfig} from './strategy-sma-crossover/smaCrossover.js';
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
export {ChartHealth, type ChartHealthOptions} from './util/ChartHealth.js';
export {
  classifyChartHealth,
  type HealthReport,
  type WeaknessCategory,
  type WeaknessCheck,
  type WeaknessCheckName,
  type WeaknessMeasure,
  type WeaknessVerdict,
} from './util/chartHealthChecks.js';
export * from './report/index.js';
export {
  SP500HeatmapReport,
  SP500HeatmapSchema,
  type SP500HeatmapConfig,
} from './report-sp500-heatmap/SP500HeatmapReport.js';
export {
  hashMomentumRanking,
  SP500MomentumReport,
  SP500MomentumSchema,
  type SP500MomentumConfig,
} from './report-sp500-momentum/SP500MomentumReport.js';
export {
  ScalpScannerReport,
  ScalpScannerSchema,
  type ScalpScannerConfig,
} from './report-scalp-scanner/ScalpScannerReport.js';

export {fetchMomentumBars, type MomentumBarsResult} from './portfolio-momentum/fetchMomentumBars.js';
export {
  DEFAULT_MOMENTUM_CONFIG,
  type MomentumBar,
  type MomentumConfig,
  type Ranked,
} from './portfolio-momentum/momentumPortfolio.js';
export {
  type Holding,
  planRebalance,
  rankLatest,
  type RebalanceOrder,
  type RebalancePlan,
} from './portfolio-momentum/momentumRebalance.js';
export {
  replayIntervalStrategy,
  type ReplayOptions,
  type ReplayResult,
} from './portfolio-momentum/replayIntervalStrategy.js';
export {SP500_TICKERS, SP500_TIMEZONE} from './util/sp500Tickers.js';
export {
  MomentumPortfolioSchema,
  MomentumPortfolioStrategy,
  windowKey,
  type MomentumPortfolioConfig,
} from './strategy-momentum-portfolio/MomentumPortfolioStrategy.js';
