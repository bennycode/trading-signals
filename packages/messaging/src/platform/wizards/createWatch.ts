import Big from 'big.js';
import {ms} from 'ms';
import type {TradingPair} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../../broker/getAccountBrokerClient.js';
import {Account} from '../../database/models/Account.js';
import {Watch} from '../../database/models/Watch.js';
import {logger} from '../../logger.js';
import {assertInterval} from '../../validation/assertInterval.js';
import type {parseThreshold} from '../../validation/parseThreshold.js';

type NewWatch = {
  accountId: number;
  direction: 'up' | 'down';
  interval: string;
  pair: TradingPair;
  pairStr: string;
  threshold: NonNullable<ReturnType<typeof parseThreshold>>;
  userId: string;
};

/** Stores a watch whose alert price is measured from the latest candle. */
export async function createWatch({accountId, direction, interval, pair, pairStr, threshold, userId}: NewWatch) {
  try {
    const account = Account.findByPk(accountId);
    if (!account || account.userId !== userId) {
      return {error: 'Account not found.', ok: false as const};
    }
    const client = getAccountBrokerClient(account);
    const smallestInterval = client.getSmallestInterval();
    const intervalMs = assertInterval(interval);
    if (intervalMs < smallestInterval) {
      return {
        error: `Minimum interval for ${account.exchange} is ${ms(smallestInterval, {long: true})}.`,
        ok: false as const,
      };
    }
    const candle = await client.getLatestCandle(pair, smallestInterval);
    const baselinePrice = candle.close;
    const multiplier = new Big(direction === 'up' ? 1 : -1);
    const alertPrice =
      threshold.type === 'percent'
        ? new Big(baselinePrice).times(new Big(1).plus(multiplier.times(threshold.value).div(100)))
        : new Big(baselinePrice).plus(multiplier.times(threshold.value));
    const watch = Watch.create({
      accountId,
      alertPrice: alertPrice.toString(),
      baselinePrice: baselinePrice.toString(),
      intervalMs,
      pair: pairStr,
      thresholdDirection: threshold.direction,
      thresholdType: threshold.type,
      thresholdValue: threshold.value.toString(),
    });
    return {alertPrice: alertPrice.toString(), baselinePrice, counter: pair.counter, ok: true as const, watch};
  } catch (error) {
    /*
     * Log ONLY the message — axios errors carry the API key and secret
     * in their headers.
     */
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error({message}, 'watchAdd wizard failed');
    return {error: message, ok: false as const};
  }
}
