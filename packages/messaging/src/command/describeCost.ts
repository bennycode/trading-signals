import {previewOrder, type Broker, type CandleFeed, type OrderRequest, type TradingPair} from '@typedtrader/exchange';

/** The order can still be confirmed when this fails, since the broker has the last word on what it accepts. */
export async function describeCost(
  client: Broker & CandleFeed,
  pair: TradingPair,
  request: OrderRequest
): Promise<string> {
  try {
    const {estimatedFee, estimatedNotional} = await previewOrder(client, pair, request);
    return `Value ~${estimatedNotional.toFixed(2)} ${pair.counter}, fee ~${estimatedFee.total.toFixed(2)} ${pair.counter}`;
  } catch (error) {
    return `No estimate: ${error instanceof Error ? error.message : 'unknown error'}`;
  }
}
