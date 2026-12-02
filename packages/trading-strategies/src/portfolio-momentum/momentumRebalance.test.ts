import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {DEFAULT_MOMENTUM_CONFIG, type Ranked} from './momentumPortfolio.js';
import {MIN_TRADE_FRACTION, planRebalance} from './momentumRebalance.js';

const CONFIG = {...DEFAULT_MOMENTUM_CONFIG, topN: 4};

function ranked(symbols: string[]): Ranked[] {
  return symbols.map((symbol, index) => ({atr: 2, returnPct: 100 - index, symbol}));
}

const PRICES = new Map([
  ['AAA', new Big(100)],
  ['BBB', new Big(100)],
  ['CCC', new Big(100)],
  ['DDD', new Big(100)],
  ['OLD', new Big(50)],
]);

describe('planRebalance', () => {
  it('sells what left the ranking and buys what entered', () => {
    const plan = planRebalance({
      config: CONFIG,
      equity: new Big(400),
      holdings: [{price: new Big(50), size: new Big(2), symbol: 'OLD'}],
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });

    expect(plan.orders.filter(order => order.kind === 'sell').map(order => order.symbol)).toStrictEqual(['OLD']);
    expect(plan.orders.filter(order => order.kind === 'buy').map(order => order.symbol)).toStrictEqual([
      'AAA',
      'BBB',
      'CCC',
      'DDD',
    ]);
    expect(plan.perName.toFixed(), 'four names share the account equally').toBe('100');
  });

  it('leaves a holding that is already at its target alone', () => {
    const plan = planRebalance({
      config: CONFIG,
      equity: new Big(400),
      holdings: ['AAA', 'BBB', 'CCC', 'DDD'].map(symbol => ({price: new Big(100), size: new Big(1), symbol})),
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });

    expect(plan.orders, 'nothing drifted, so nothing should be traded').toStrictEqual([]);
  });

  it('ignores drift too small to be worth a spread', () => {
    const barelyOff = new Big(1).plus(MIN_TRADE_FRACTION / 2);
    const plan = planRebalance({
      config: CONFIG,
      equity: new Big(400),
      holdings: ['AAA', 'BBB', 'CCC', 'DDD'].map(symbol => ({price: new Big(100), size: barelyOff, symbol})),
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });

    expect(plan.orders).toStrictEqual([]);
  });

  it('trims a holding that ran past its target', () => {
    const plan = planRebalance({
      config: CONFIG,
      equity: new Big(400),
      holdings: [{price: new Big(100), size: new Big(3), symbol: 'AAA'}],
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });
    const trim = plan.orders.find(order => order.symbol === 'AAA');

    expect(trim?.kind, 'a winner is sold down to its share, which is how a gain is taken').toBe('sell');
    expect(trim?.size.toFixed(), 'three hundred held against a hundred target').toBe('2');
  });

  it('places a floor a multiple of the average range under each name', () => {
    const plan = planRebalance({
      config: {...CONFIG, exit: {atrMultiple: 2, kind: 'atrFloor', reArm: true}},
      equity: new Big(400),
      holdings: [],
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });

    expect(plan.floors.get('AAA')?.toFixed(), 'two ranges of 2 below a price of 100').toBe('96');
  });

  it('sets no floor when the exit is switched off', () => {
    const plan = planRebalance({
      config: {...CONFIG, exit: {kind: 'none'}},
      equity: new Big(400),
      holdings: [],
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });

    expect(plan.floors.size).toBe(0);
  });

  /*
   * The failure this exists for: a month where the price fetch came back short would otherwise put
   * the whole account into whichever few names did rank.
   */
  it('refuses to trade a ranking too short to fill the portfolio', () => {
    const plan = planRebalance({
      config: CONFIG,
      equity: new Big(400),
      holdings: [],
      prices: PRICES,
      target: ranked(['AAA', 'BBB']),
    });

    expect(plan.refusal, 'two of four names is a data problem, not a portfolio').toMatch(/Only 2 of 4/);
    expect(plan.orders, 'a refusal places nothing').toStrictEqual([]);
  });

  it('refuses an account with nothing to allocate', () => {
    const plan = planRebalance({
      config: CONFIG,
      equity: new Big(0),
      holdings: [],
      prices: PRICES,
      target: ranked(['AAA', 'BBB', 'CCC', 'DDD']),
    });

    expect(plan.refusal).toMatch(/nothing to allocate/);
  });
});
