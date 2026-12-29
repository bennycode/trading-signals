import Big from 'big.js';
import {AlpacaBrokerMock} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';

export interface Balances {
  baseBalance: string;
  counterBalance: string;
}

/** Holding a whole unit of the base asset, which is what a close rule needs to have anything to sell. */
export const holdingFromTheStart: Balances = {baseBalance: '1', counterBalance: '0'};

/** Flat with cash to spend, which is what an open rule needs. */
export const flatWithCash: Balances = {baseBalance: '0', counterBalance: '50000'};

/**
 * `history` is what the strategy's own warm-up asks the broker for, which is separate from the
 * candles it is tested on: bars dated before the first of those, as a real exchange would serve.
 */
function brokerOptions(
  balances: Balances,
  history: readonly Candle[]
): ConstructorParameters<typeof AlpacaBrokerMock>[0] {
  return {
    balances: new Map([
      ['BTC', {available: new Big(balances.baseBalance), hold: new Big(0)}],
      ['USDT', {available: new Big(balances.counterBalance), hold: new Big(0)}],
    ]),
    marketData: {
      getCandles: async (_pair, {startTimeFirstCandle, startTimeLastCandle}) =>
        history.filter(
          candle =>
            candle.openTimeInMillis >= Date.parse(startTimeFirstCandle) &&
            candle.openTimeInMillis <= Date.parse(startTimeLastCandle)
        ),
    },
  };
}

export function createBroker(balances: Balances, history: Candle[] = []) {
  return new AlpacaBrokerMock(brokerOptions(balances, history));
}
