import Big from 'big.js';
import type {TradingPair} from '@typedtrader/exchange';
import type {BacktestConfig} from './BacktestConfig.js';

/** What the pair's holdings are worth at a price, counting what open orders hold back. */
export async function portfolioValue(
  broker: BacktestConfig['broker'],
  tradingPair: TradingPair,
  price: Big
): Promise<Big> {
  const balances = await broker.listBalances();
  const total = (currency: string) => {
    const balance = balances.find(item => item.currency === currency);
    return new Big(balance?.available ?? 0).plus(balance?.hold ?? 0);
  };
  return total(tradingPair.base).mul(price).plus(total(tradingPair.counter));
}
