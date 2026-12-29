import {AlpacaMarketData, MarketDataSource, Trading212Broker, type Candle} from '@typedtrader/exchange';

/*
 * Trading212's factory requires a data source even for account and order commands, so this
 * stands in when no Alpaca credentials are around to build a real one. It fails on the candle
 * calls alone, which keeps `balances` and `orders` working for a Trading212-only setup.
 */
class UnavailableMarketData extends MarketDataSource {
  readonly #reason: string;

  constructor(prefix: string) {
    super();
    this.#reason = `Trading212 publishes no candles of its own, so the CLI borrows Alpaca's feed. Set ${prefix}_API_KEY and ${prefix}_API_SECRET to use it.`;
  }

  async getCandles(): Promise<Candle[]> {
    throw new Error(this.#reason);
  }

  protected override async getNewestCandles(): Promise<Candle[]> {
    throw new Error(this.#reason);
  }

  async watchCandles(): Promise<string> {
    throw new Error(this.#reason);
  }

  unwatchCandles(): void {}
  disconnect(): void {}
}

/**
 * The feed Trading212 borrows, because it publishes no bars and no public stream of its own.
 *
 * Alpaca's, in the same environment as the command: its paper and live keys are separate and
 * serve different data hosts, so a `--live` Trading212 command pairs with the live Alpaca keys.
 * The vendor ticker is Trading212's own problem — {@link Trading212Broker.toSymbolPair}
 * turns `FB_US_EQ` into `META` before anything reaches this.
 */
export function borrowedMarketData(live: boolean, env: NodeJS.ProcessEnv): MarketDataSource {
  const prefix = `ALPACA_${live ? 'LIVE' : 'PAPER'}`;
  const apiKey = env[`${prefix}_API_KEY`];
  const apiSecret = env[`${prefix}_API_SECRET`];

  if (!apiKey || !apiSecret) {
    return new UnavailableMarketData(prefix);
  }

  return new AlpacaMarketData({apiKey, apiSecret, usePaperTrading: !live});
}
