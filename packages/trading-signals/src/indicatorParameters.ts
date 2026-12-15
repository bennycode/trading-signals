import {SMOOTHING_AVERAGES, type MovingAverageTypes} from './trend/MA/MovingAverageTypes.js';
import type {MovingAverage} from './trend/MA/MovingAverage.js';
import type {BollingerBands} from './volatility/BBANDS/BollingerBands.js';

import type * as trend from './trend/index.js';
import type * as momentum from './momentum/index.js';
import type * as volume from './volume/index.js';
import type * as volatility from './volatility/index.js';

type Library = typeof trend & typeof momentum & typeof volume & typeof volatility;

type Kind<T> = T extends number
  ? {kind: 'number'}
  : T extends boolean
    ? {kind: 'boolean'}
    : T extends string
      ? {kind: 'inputShape'}
      : T extends MovingAverageTypes
        ? {kind: 'averageClass'; names: typeof SMOOTHING_AVERAGES}
        : T extends BollingerBands
          ? {kind: 'bands'}
          : T extends MovingAverage
            ? {kind: 'average'; names?: readonly string[]}
            : {kind: 'config'; fields: ParametersOf<T>};

type Parameter<T> = Kind<NonNullable<T>> & (undefined extends T ? {optional: true} : {optional?: false});

type ParametersOf<T> = {readonly [K in keyof T]-?: Parameter<T[K]>};
type Constructor = new (...args: never[]) => {readonly inputShape: string};
type Catalogue = {
  [K in keyof Library as Library[K] extends Constructor ? K : never]: Library[K] extends Constructor
    ? ParametersOf<ConstructorParameters<Library[K]>>
    : never;
};

export type IndicatorName = keyof Catalogue;

/** A constructor argument or a field inside a configuration object. */
export type IndicatorParameter = {readonly optional?: boolean} & (
  | {readonly kind: 'number' | 'boolean' | 'bands' | 'inputShape'}
  | {readonly kind: 'averageClass'; readonly names: readonly IndicatorName[]}
  | {readonly kind: 'average'; readonly names?: readonly IndicatorName[]}
  | {readonly kind: 'config'; readonly fields: Readonly<Record<string, IndicatorParameter>>}
);

const required = {kind: 'number'} as const;
const optional = {kind: 'number', optional: true} as const;
const smoothing = {kind: 'averageClass', names: SMOOTHING_AVERAGES, optional: true} as const;
const average = {kind: 'average'} as const;
const exponential = {kind: 'average', names: ['EMA', 'DEMA']} as const;
const config = <T>(fields: T) => ({fields, kind: 'config'}) as const;
const options = <T>(fields: T) => ({...config(fields), optional: true}) as const;
const thresholds = options({overbought: optional, oversold: optional});
const periods = options({fastPeriod: optional, slowPeriod: optional});
const alligator = options({
  jawInterval: optional,
  jawShift: optional,
  lipsInterval: optional,
  lipsShift: optional,
  teethInterval: optional,
  teethShift: optional,
});
const lookback = config({lookback: required});

/**
 * Public constructor metadata. TypeScript checks the keys, argument order, optionality and
 * nested settings against every concrete indicator exported by the four categories.
 * Defaults belong to the constructors. Input shape belongs to the configured instance.
 */
export const INDICATOR_PARAMETERS: Readonly<Record<IndicatorName, readonly IndicatorParameter[]>> = {
  AC: [required, required, required],
  AccelerationBands: [required, required, smoothing],
  AccumulativeSwingIndex: [optional],
  AD: [],
  ADOSC: [periods],
  ADX: [required, smoothing],
  ADXR: [optional, smoothing],
  Alligator: [alligator],
  ALMA: [required, optional, optional],
  AO: [required, required, smoothing],
  APO: [periods],
  Aroon: [required],
  ATR: [required, smoothing],
  BollingerBands: [required, optional],
  BollingerBandsWidth: [{kind: 'bands'}],
  BOP: [],
  BreakoutBarLow: [lookback],
  CCI: [required, thresholds],
  CFO: [optional],
  CG: [required, required],
  ChandeKrollStop: [options({interval: optional, multiplier: optional, stopInterval: optional})],
  ChandelierExit: [options({interval: optional, multiplier: optional})],
  CHOP: [optional],
  CMF: [required],
  CMO: [required, thresholds],
  ConnorsRSI: [
    options({
      percentRankInterval: optional,
      rsiInterval: optional,
      signalThresholds: thresholds,
      streakRsiInterval: optional,
    }),
  ],
  CoppockCurve: [options({longRocInterval: optional, shortRocInterval: optional, wmaInterval: optional})],
  CVI: [optional],
  DEMA: [required],
  DeMarker: [options({interval: optional, signalThresholds: thresholds})],
  DerivativeOscillator: [
    options({ema1Interval: optional, ema2Interval: optional, rsiInterval: optional, smaInterval: optional}),
  ],
  DisparityIndex: [optional, smoothing],
  DMA: [required, required, smoothing],
  DonchianChannels: [optional],
  DPO: [optional],
  DX: [required, smoothing],
  ElderRay: [optional],
  EMA: [required],
  EMV: [required, optional],
  ER: [required, options({trending: optional})],
  FisherTransform: [optional],
  ForceIndex: [optional],
  FRAMA: [required],
  GannHiLo: [options({highInterval: optional, lowInterval: optional})],
  GAPO: [optional],
  GatorOscillator: [alligator],
  HigherLowTrail: [config({lookback: required, monotonic: {kind: 'boolean', optional: true} as const})],
  HMA: [required],
  HTTrendline: [],
  IBS: [thresholds],
  IchimokuCloud: [options({baseInterval: optional, conversionInterval: optional, spanBInterval: optional})],
  IMI: [optional, thresholds],
  IQR: [required],
  KAMA: [required],
  KeltnerChannels: [options({atrInterval: optional, emaInterval: optional, multiplier: optional})],
  KST: [
    options({
      roc1: optional,
      roc2: optional,
      roc3: optional,
      roc4: optional,
      sma1: optional,
      sma2: optional,
      sma3: optional,
      sma4: optional,
    }),
  ],
  KVO: [optional, optional],
  LaguerreRSI: [options({gamma: optional, signalThresholds: thresholds})],
  LinearRegression: [required],
  MACD: [exponential, exponential, exponential],
  MAD: [required],
  MAMA: [options({fastLimit: optional, slowLimit: optional})],
  MarketFacilitationIndex: [],
  MassIndex: [optional],
  McGinleyDynamic: [required],
  MFI: [required, thresholds],
  MOM: [required],
  NATR: [required, smoothing],
  NVI: [],
  OBV: [required],
  PercentB: [options({deviationMultiplier: optional, interval: optional, signalThresholds: thresholds})],
  PGO: [options({interval: optional, signalThresholds: thresholds})],
  PMO: [options({signalInterval: optional, smoothing1: optional, smoothing2: optional})],
  PPO: [periods],
  PremierStochastic: [options({smoothInterval: optional, stochInterval: optional})],
  ProjectionOscillator: [options({interval: optional, signalThresholds: thresholds})],
  PSAR: [config({accelerationMax: required, accelerationStep: required})],
  PSL: [options({interval: optional, signalThresholds: thresholds})],
  PVI: [],
  PVO: [periods],
  PVT: [],
  QQE: [options({fastFactor: optional, rsiInterval: optional, smoothInterval: optional})],
  Qstick: [optional],
  RandomWalkIndex: [optional],
  RCI: [optional, thresholds],
  REI: [required, thresholds],
  RelativeVigorIndex: [optional],
  RelativeVolatilityIndex: [options({interval: optional, signalThresholds: thresholds, stddevInterval: optional})],
  RMA: [required],
  RMI: [options({interval: optional, momentum: optional, signalThresholds: thresholds})],
  ROC: [required],
  RogersSatchellVolatility: [optional],
  RSI: [required, smoothing, thresholds],
  RVOL: [required],
  SMA: [required],
  SMA15: [required],
  SMI: [options({interval: optional, smooth1: optional, smooth2: optional}), thresholds],
  STC: [
    options({cycleInterval: optional, fastInterval: optional, signalThresholds: thresholds, slowInterval: optional}),
  ],
  StochasticOscillator: [config({dPeriod: required, kPeriod: required, kSlowingPeriod: required}), thresholds],
  StochasticRSI: [required, smoothing, options({d: average, k: average}), thresholds],
  SuperSmoother: [required],
  SuperTrend: [options({interval: optional, multiplier: optional})],
  SwingHigh: [lookback],
  SwingIndex: [optional],
  SwingLow: [lookback],
  T3: [required, optional],
  TDS: [],
  TEMA: [required],
  TR: [],
  TRIMA: [required],
  TRIX: [required],
  TSI: [options({longPeriod: optional, shortPeriod: optional})],
  TTMSqueeze: [options({bbInterval: optional, bbMultiplier: optional, kcInterval: optional, kcMultiplier: optional})],
  UlcerIndex: [optional],
  UltimateOscillator: [options({longPeriod: optional, mediumPeriod: optional, shortPeriod: optional}), thresholds],
  VHF: [optional],
  VIDYA: [required],
  VolatilityStop: [options({interval: optional, multiplier: optional})],
  VortexIndicator: [optional],
  VROC: [required],
  VWAP: [],
  VWMA: [required, smoothing, optional],
  WAD: [],
  WaddahAttarExplosion: [
    options({
      atrInterval: optional,
      bandsInterval: optional,
      bandsMultiplier: optional,
      deadZoneMultiplier: optional,
      longInterval: optional,
      sensitivity: optional,
      shortInterval: optional,
    }),
  ],
  WaveTrend: [options({averageInterval: optional, channelInterval: optional, smoothingInterval: optional})],
  WilliamsR: [required, thresholds],
  WMA: [required],
  WSMA: [required],
  ZigZag: [config({deviation: required})],
  ZLEMA: [required],
  ZScore: [required, options({...thresholds.fields, inputShape: {kind: 'inputShape', optional: true} as const})],
} satisfies Catalogue;
