import {MarketDataSourceKey} from '../../database/models/MarketDataSourceKey.js';
import {formatTelegramTable} from '../formatTable.js';

export const marketDataList = async (userId: string) => {
  const sources = MarketDataSourceKey.findByUserId(userId);
  if (sources.length === 0) {
    return 'No market data sources found. Use /marketDataAdd to add one.';
  }
  return formatTelegramTable(`Market data sources: ${sources.length}`, sources, [
    {align: 'right', header: 'ID', value: source => String(source.id)},
    {header: 'Provider', value: source => source.provider},
  ]);
};
