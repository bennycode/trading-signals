import {describe, expect, it} from 'vitest';
import Big from 'big.js';
import {AlpacaBroker, AlpacaBrokerMock, OrderSide, OrderType} from '@typedtrader/exchange';
import type {Candle, FeeRate} from '@typedtrader/exchange';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';
import {
  backtest,
  candlesAt,
  dailyCandles,
  flatWithCash,
  holdingFromTheStart,
  tradeLog,
  tradingPair,
} from '../engine/testing.js';
import {Scalp} from './scalp.js';

/** The live candles start here, so the daily history has to close before it. */
const START = Date.UTC(2025, 1, 1);

/**
 * Thirty days that end where they started, which is the market this strategy is made for: a
 * month of movement that went nowhere reads as range-bound however wide the swings were.
 */
const RANGING = dailyCandles(
  Array.from({length: 30}, (_, day) => String(100 + Math.abs(5 - (day % 10)))),
  START
);

/** Thirty days of one-way movement, where every scalp sells something that keeps rising. */
const TRENDING = dailyCandles(
  Array.from({length: 30}, (_, day) => String(100 + day * 2)),
  START
);

describe('Scalp', () => {
  it('sells each entry above its fill and buys back an offset below the exit', async () => {
    // EMA(3) sits at 100 after three flat candles, so the candle at 105 is the entry.
    const candles = candlesAt(['100', '100', '100', '105', '105', '107', '106', '106'], START);

    const result = await backtest(new Scalp({emaPeriod: 3, offset: '1'}), candles, flatWithCash, RANGING);

    expect(
      tradeLog(result).map(trade => trade.replace(/ [\d.]+ @ /, ' @ ')),
      'a full round trip and the next entry'
    ).toStrictEqual(['BUY @ 105', 'SELL @ 107', 'BUY @ 106']);
  });

  it.each<{feeRates: FeeRate; name: string}>([
    {feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)}, name: 'no fees'},
    {feeRates: AlpacaBroker.DEFAULT_CRYPTO_FEE_RATES, name: 'commissions'},
    {
      feeRates: {
        CURRENCY_CONVERSION_FEE: new Big('0.0015'),
        [OrderType.LIMIT]: new Big(0),
        [OrderType.MARKET]: new Big(0),
      },
      name: 'currency conversion',
    },
  ])('earns the offset on every round trip after $name', async ({feeRates}) => {
    const offset = 0.2;
    // Both legs have to fill at their limit rather than at a better open, so the bars reach past it.
    const swing = (candle: Candle): Candle => ({...candle, high: '107', low: '104'});
    const candles = [
      ...candlesAt(['100', '100', '100', '105', '105'], START),
      ...candlesAt(['105', '106', '105'], START + 5 * 60_000).map(swing),
    ];
    const broker = new AlpacaBrokerMock({
      balances: new Map([[tradingPair.counter, {available: new Big(50_000), hold: new Big(0)}]]),
      feeRates,
      marketData: {getCandles: async () => RANGING},
    });

    const {trades} = await new BacktestExecutor({
      broker,
      candles,
      strategy: new Scalp({emaPeriod: 3, offset: String(offset)}),
      tradingPair,
    }).execute();

    expect(trades.map(trade => trade.side)).toStrictEqual([
      OrderSide.BUY,
      OrderSide.SELL,
      OrderSide.BUY,
      OrderSide.SELL,
    ]);
    // The mock charges commissions only, so what the conversion costs is taken off here.
    const conversion = feeRates.CURRENCY_CONVERSION_FEE ?? 0;
    const perUnit = trades.map(({fee, price, side, size}) => {
      const fees = fee.div(size).plus(price.mul(conversion));
      return side === OrderSide.BUY ? price.plus(fees).mul(-1) : price.minus(fees);
    });
    const [firstBuy = 0, firstSell = 0, secondBuy = 0, secondSell = 0] = perUnit.map(Number);
    // The broker rounds a limit price down to its tick, which costs up to one tick of the margin.
    const tick = 0.01;
    expect(Math.abs(firstBuy + firstSell - offset), 'entered at market').toBeLessThan(tick);
    expect(Math.abs(secondBuy + secondSell - offset), 'entered at a limit').toBeLessThan(tick);
  });

  it('refuses an instrument that is trending rather than ranging', async () => {
    const candles = candlesAt(['100', '100', '100', '105', '105', '106', '106'], START);
    const config = {emaPeriod: 3, offset: '1'} as const;

    const trending = await backtest(new Scalp(config), candles, flatWithCash, TRENDING);
    const ranging = await backtest(new Scalp(config), candles, flatWithCash, RANGING);

    expect(trending.trades, 'a one-way market is no place to scalp').toHaveLength(0);
    expect(ranging.trades.length, 'the same candles on a ranging instrument do trade').toBeGreaterThan(0);
  });

  it('derives the offset from the instrument when none is configured', async () => {
    const candles = candlesAt(['100', '100', '100', '105', '105', '110', '110'], START);

    const withHistory = await backtest(new Scalp({emaPeriod: 3}), candles, flatWithCash, RANGING);
    const withoutHistory = await backtest(new Scalp({emaPeriod: 3}), candles, flatWithCash);

    expect(withHistory.trades.length, 'the daily range is enough to price both legs').toBeGreaterThan(0);
    expect(
      withoutHistory.trades,
      'with neither a configured nor a derivable offset there is no price to offer'
    ).toHaveLength(0);
  });

  it('waits an offset below its exit to re-enter, even for a position it adopted', async () => {
    /*
     * A position the strategy did not open leaves no entry behind, so phasing on the entry count
     * would send it back to the EMA rule after that position is sold — which buys at market, into
     * a price that has already run away, instead of waiting an offset below the exit.
     */
    const candles = candlesAt(['100', '101', '102', '103'], START);

    const result = await backtest(new Scalp({emaPeriod: 2, offset: '1'}), candles, holdingFromTheStart, RANGING);

    expect(
      result.trades.map(trade => trade.side),
      'the adopted position is sold, and the re-entry rests below the exit instead of chasing'
    ).toStrictEqual([OrderSide.SELL]);
  });

  it('stops scalping for good once the stop-loss fires', async () => {
    const strategy = new Scalp({emaPeriod: 3, offset: '1', stopLossPct: '5'});
    const candles = candlesAt(['100', '100', '94', '94', '200', '200'], START);

    const result = await backtest(strategy, candles, holdingFromTheStart, RANGING);

    expect(result.trades, 'the stop sells and the rally that follows is not scalped').toHaveLength(1);
    expect(result.trades[0]?.advice.reason, 'the stop-loss rule is the one that fired').toContain('Stop-loss');
    expect(strategy.ledger.lastExitFinal, 'the exit is recorded as terminal').toBe(true);
  });
});
