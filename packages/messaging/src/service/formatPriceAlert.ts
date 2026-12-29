import {TradingPair} from '@typedtrader/exchange';
import type {WatchAttributes} from '../database/models/Watch.js';

export function formatPriceAlert(watch: WatchAttributes, currentPrice: number): string {
  const {counter} = TradingPair.fromString(watch.pair, ',');

  const dirSymbol = watch.thresholdDirection === 'up' ? '+' : '-';
  const thresholdDisplay =
    watch.thresholdType === 'percent'
      ? `${dirSymbol}${watch.thresholdValue}%`
      : `${dirSymbol}${watch.thresholdValue} ${counter}`;

  const baselinePrice = parseFloat(watch.baselinePrice);
  const diff = currentPrice - baselinePrice;
  const diffPercent = ((diff / baselinePrice) * 100).toFixed(2);
  const diffDisplay = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)} ${counter} (${diff >= 0 ? '+' : ''}${diffPercent}%)`;

  return `Price Alert Triggered!\n\nPair: ${watch.pair}\nBaseline: ${watch.baselinePrice} ${counter}\nAlert price: ${watch.alertPrice} ${counter}\nCurrent: ${currentPrice} ${counter}\nDiff: ${diffDisplay}\nThreshold: ${thresholdDisplay}\n\nThis watch has been automatically removed.`;
}
