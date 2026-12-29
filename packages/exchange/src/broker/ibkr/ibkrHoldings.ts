import Big from 'big.js';
import {OrderPosition, type Balance, type Holding} from '../Broker.js';
import {IBKR_LEDGER_BASE_KEY, type IbkrLedger, type IbkrPosition} from './api/schema/AccountSchema.js';
import {toBig} from './ibkrNumbers.js';

/**
 * Cash per currency plus one entry per held instrument.
 *
 * `available` comes from `settledcash` rather than `cashbalance`: on a cash account
 * (`STKCASH`) unsettled sale proceeds show up in the balance but cannot fund a purchase, so
 * quoting them as available gets orders rejected at submission. The difference between the two
 * is money in transit, which is what `hold` means.
 */
export function toBalances(ledger: IbkrLedger, positions: IbkrPosition[]): Balance[] {
  const balances: Balance[] = [];

  for (const [key, entry] of Object.entries(ledger)) {
    // `BASE` restates every other entry in the account currency, so counting it double-counts.
    if (key === IBKR_LEDGER_BASE_KEY) {
      continue;
    }

    const cashBalance = toBig(entry.cashbalance);
    const settledCash =
      entry.settledcash === null || entry.settledcash === undefined ? cashBalance : toBig(entry.settledcash);
    const unsettled = cashBalance.minus(settledCash);

    balances.push({
      available: settledCash.toString(),
      currency: entry.currency ?? key,
      // Unsettled proceeds can go negative on a margin account; a negative hold would be noise.
      hold: unsettled.gt(0) ? unsettled.toString() : '0',
      position: OrderPosition.LONG,
    });
  }

  for (const position of positions) {
    const size = new Big(position.position);
    if (size.eq(0)) {
      continue;
    }
    const currency = position.ticker ?? position.contractDesc;
    if (!currency) {
      continue;
    }
    balances.push({
      available: size.abs().toString(),
      currency,
      hold: '0',
      // IBKR encodes a short as a negative quantity; the neutral type keeps size unsigned.
      position: size.lt(0) ? OrderPosition.SHORT : OrderPosition.LONG,
    });
  }

  return balances;
}

export function toHoldings(positions: IbkrPosition[]): Holding[] {
  return positions.flatMap(({avgCost, contractDesc, currency, mktValue, position, ticker}) => {
    const symbol = ticker ?? contractDesc;
    if (position === 0 || !symbol) {
      return [];
    }
    return {
      // `avgCost` already counts a contract's multiplier, as `mktValue` does; `avgPrice` does not.
      costBasis: typeof avgCost === 'number' ? new Big(avgCost).times(position).toFixed() : undefined,
      currency: currency ?? '?',
      position: position < 0 ? OrderPosition.SHORT : OrderPosition.LONG,
      size: new Big(position).abs().toFixed(),
      symbol,
      value: typeof mktValue === 'number' ? new Big(mktValue).toFixed() : undefined,
    };
  });
}
