import type {Candle} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import type {IbkrAPI} from './api/IbkrAPI.js';
import {IbkrBrokerMapper} from './IbkrBrokerMapper.js';
import type {IbkrConidResolver} from './IbkrConidResolver.js';
import {toBarSize, toStartTime} from './ibkrHistoryWindow.js';

export type IbkrBarWindow = {period: string; startTime?: Date};

export async function readIbkrBars(
  api: IbkrAPI,
  conids: IbkrConidResolver,
  pair: TradingPair,
  intervalInMillis: number,
  window: IbkrBarWindow
): Promise<Candle[]> {
  const conid = await conids.getConid(pair);
  const history = await api.getHistory({
    bar: toBarSize(intervalInMillis),
    conid,
    period: window.period,
    ...(window.startTime ? {startTime: toStartTime(window.startTime)} : {}),
  });

  return (history.data ?? []).map(bar =>
    IbkrBrokerMapper.toCandle(bar, pair, intervalInMillis, history.volumeFactor ?? 1)
  );
}

export function withinWindow(bars: readonly Candle[], fromInMillis: number, toInMillis: number): Candle[] {
  return bars.filter(({openTimeInMillis}) => openTimeInMillis >= fromInMillis && openTimeInMillis <= toInMillis);
}

export function requireBars(bars: Candle[], pair: TradingPair, intervalInMillis: number): Candle[] {
  if (bars.length === 0) {
    throw new Error(`IBKR returned no ${intervalInMillis} ms candles for ${pair.asString('/')}.`);
  }
  return bars;
}
