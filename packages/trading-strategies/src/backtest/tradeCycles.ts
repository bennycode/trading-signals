import Big from 'big.js';
import {OrderSide} from '@typedtrader/exchange';
import type {BacktestTrade} from './BacktestResult.js';

/** What a unit cost, or brought in, on average: a fee raises the price of a buy and lowers that of a sell. */
function averagePrice(trades: readonly BacktestTrade[]): Big {
  const totalSize = trades.reduce((sum, trade) => sum.plus(trade.size), new Big(0));
  const totalValue = trades.reduce((sum, trade) => {
    const value = sum.plus(trade.price.mul(trade.size));
    return trade.side === OrderSide.BUY ? value.plus(trade.fee) : value.minus(trade.fee);
  }, new Big(0));
  return totalValue.div(totalSize);
}

/** Pairs buys with the sells that follow them into round trips. */
export function buildCycles(trades: BacktestTrade[]): {buyAvgPrice: Big; sellAvgPrice: Big}[] {
  const cycles: {buyAvgPrice: Big; sellAvgPrice: Big}[] = [];
  let pendingBuys: BacktestTrade[] = [];
  let pendingSells: BacktestTrade[] = [];

  const closeCycle = () => {
    if (pendingSells.length > 0) {
      cycles.push({
        buyAvgPrice: averagePrice(pendingBuys),
        sellAvgPrice: averagePrice(pendingSells),
      });
    }
    pendingBuys = [];
    pendingSells = [];
  };

  for (const trade of trades) {
    if (trade.side === OrderSide.BUY) {
      // A buy after the position was sold down starts the next cycle.
      if (pendingSells.length > 0) {
        closeCycle();
      }
      pendingBuys.push(trade);
    } else if (pendingBuys.length > 0) {
      pendingSells.push(trade);
    }
  }
  closeCycle();

  return cycles;
}
