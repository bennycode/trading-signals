import * as fc from 'fast-check';
import * as Signals from '../index.js';
import type {ContractIndicator} from './expectReplacementMatchesReplay.js';
import {expectFiniteReadings, expectSettledReadings, PRICES, PROPERTY_OPTIONS} from './testIndicatorProperties.js';

/*
 * The shared contract tests every indicator with one fixed configuration. Short periods are where
 * divisions by zero and smoothing weights above one hide, so these are drawn at random.
 */
const byInterval: Record<string, (a: number, b: number, c: number) => ContractIndicator<number>> = {
  ALMA: a => new Signals.ALMA(a),
  APO: (a, b) => new Signals.APO({fastPeriod: a, slowPeriod: a + b}),
  BollingerBands: a => new Signals.BollingerBands(a),
  CMO: a => new Signals.CMO(a),
  CoppockCurve: (a, b, c) => new Signals.CoppockCurve({longRocInterval: a, shortRocInterval: b, wmaInterval: c}),
  DEMA: a => new Signals.DEMA(a),
  DisparityIndex: a => new Signals.DisparityIndex(a),
  DPO: a => new Signals.DPO(a),
  EMA: a => new Signals.EMA(a),
  HMA: a => new Signals.HMA(a),
  IQR: a => new Signals.IQR(a),
  KAMA: a => new Signals.KAMA(a),
  MAD: a => new Signals.MAD(a),
  MOM: a => new Signals.MOM(a),
  PMO: (a, b, c) => new Signals.PMO({signalInterval: c, smoothing1: a, smoothing2: b}),
  PPO: (a, b) => new Signals.PPO({fastPeriod: a, slowPeriod: a + b}),
  PSL: a => new Signals.PSL({interval: a}),
  RMA: a => new Signals.RMA(a),
  RMI: (a, b) => new Signals.RMI({interval: a, momentum: b}),
  ROC: a => new Signals.ROC(a),
  RSI: a => new Signals.RSI(a),
  SMA: a => new Signals.SMA(a),
  StochasticRSI: a => new Signals.StochasticRSI(a),
  SuperSmoother: a => new Signals.SuperSmoother(a + 1),
  T3: a => new Signals.T3(a),
  TEMA: a => new Signals.TEMA(a),
  TRIMA: a => new Signals.TRIMA(a),
  TRIX: a => new Signals.TRIX(a),
  TSI: (a, b) => new Signals.TSI({longPeriod: a + b, shortPeriod: a}),
  UlcerIndex: a => new Signals.UlcerIndex(a),
  VHF: a => new Signals.VHF(a),
  VIDYA: a => new Signals.VIDYA(a),
  WMA: a => new Signals.WMA(a),
  WSMA: a => new Signals.WSMA(a),
  ZLEMA: a => new Signals.ZLEMA(a),
};

const period = fc.integer({max: 4, min: 1});

describe.each(Object.entries(byInterval))('%s with short periods', (_, create) => {
  it('yields finite readings', async () => {
    await fc.assert(
      fc.property(period, period, period, PRICES.series, (a, b, c, prices) =>
        expectFiniteReadings(create(a, b, c), prices)
      ),
      PROPERTY_OPTIONS
    );
  });

  it('settles once the market goes flat', async () => {
    await fc.assert(
      fc.property(period, period, period, PRICES.series, (a, b, c, prices) =>
        expectSettledReadings(create(a, b, c), prices, prices[prices.length - 1])
      ),
      {...PROPERTY_OPTIONS, numRuns: 20}
    );
  });
});
