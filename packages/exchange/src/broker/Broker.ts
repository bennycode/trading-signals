import Big from 'big.js';
import {acceptedClientOrderId} from './acceptedClientOrderId.js';
import {BrokerContract} from './BrokerContract.js';
import {chargedAs, type ExchangeAvailableBalance, type FeeEstimateOrder, type Fill} from './brokerTypes.js';
import {feeOf} from './feeOf.js';
import {OrderSide, OrderType} from './orderEnums.js';
import type {
  LimitOrderOptions,
  MarketOrderOptions,
  PendingLimitOrder,
  PendingMarketOrder,
  PendingStopLimitOrder,
  PendingStopOrder,
  StopLimitOrderOptions,
  StopOrderOptions,
} from './orderTypes.js';
import {
  resolveProfitableExitPrice,
  type ExitPriceEntry,
  type ExitPriceOptions,
  type ProfitableExitPrice,
} from './profitableExitPrice.js';
import {replaceStopOrder} from './replaceStopOrder.js';
import type {TradingPair} from './TradingPair.js';

export * from './brokerTypes.js';
export * from './orderTypes.js';
export {CandleBaseSchema, CandleSchema} from '../schemas.js';
export {OrderPosition, OrderSide, OrderType} from './orderEnums.js';
export type {Candle, CandleBase} from '../schemas.js';

export abstract class Broker extends BrokerContract {
  /**
   * If there are no recently filled orders, this function can be used to assume if you have recently bought or sold an
   * asset by checking your account balance and current market price.
   *
   * @param baseBalance - Asset (i.e. "TSLA")
   * @param counterBalance - Balance that you used to buy the asset (i.e. "USD")
   * @param priceInCounter - Price of the asset
   */
  static toExchangeOrderSide(
    baseBalance: Big.BigSource,
    counterBalance: Big.BigSource,
    priceInCounter: Big.BigSource
  ): OrderSide {
    const currentBaseWorthInCounter = new Big(baseBalance).mul(priceInCounter);
    const currentCounterWorthInCounter = new Big(counterBalance);
    if (currentBaseWorthInCounter.gt(currentCounterWorthInCounter)) {
      return OrderSide.BUY;
    }
    return OrderSide.SELL;
  }

  /**
   * Find the last filled order for a pair/symbol.
   */
  async getLatestFill(pair: TradingPair, side: OrderSide): Promise<Fill | undefined> {
    const fills = await this.getFills(pair);
    return fills.find(fill => fill.side === side);
  }

  /**
   * Returns the fee for a specific type of order.
   */
  async getFeeRate(pair: TradingPair, orderType: OrderType): Promise<Big> {
    const feeRate = await this.getFeeRates(pair);
    return feeRate[chargedAs(orderType)];
  }

  /**
   * Estimate the per-leg fee for a single order before placing it. Strategies use this to
   * decide whether an expected price move covers round-trip costs. The estimate combines
   * the order-type commission rate and (when applicable) the currency-conversion rate.
   *
   * `feeAsset` is the currency the fee will actually be debited in — typically the account
   * currency, which can differ from `pair.counter` on cross-currency accounts.
   *
   * Returns the *expected* fee. Actual realised fees come back on `Fill.fee` after the
   * order executes and may differ slightly (broker-side spreads, FX rate variation).
   *
   * {@link FeeEstimateOrder} is ignored here, because a rate times a notional is the whole answer
   * for a broker that charges one. Brokers that bill per unit override this and read it.
   */
  async estimateFee(
    pair: TradingPair,
    orderType: OrderType,
    notional: Big,
    _order?: FeeEstimateOrder
  ): Promise<{commission: Big; currencyConversion: Big; total: Big; feeAsset: string}> {
    return {...feeOf(await this.getFeeRates(pair), orderType, notional), feeAsset: await this.getFeeAsset(pair)};
  }

  /**
   * The price at which closing a position finally clears a profit, once every cost is paid.
   *
   * @see {@link resolveProfitableExitPrice} for how the bound is solved and why it runs in
   * opposite directions for a long and a short.
   */
  async getProfitableExitPrice(
    pair: TradingPair,
    entry: ExitPriceEntry,
    options?: ExitPriceOptions
  ): Promise<ProfitableExitPrice> {
    return resolveProfitableExitPrice({
      broker: this,
      entry,
      feeAsset: await this.getFeeAsset(pair),
      options,
      pair,
    });
  }

  /**
   * Returns the positions that your account is holding on the exchange.
   */
  async getAvailableBalances(pair: TradingPair): Promise<ExchangeAvailableBalance> {
    const balances = await this.listBalances();

    const availableOf = (currency: string) =>
      new Big(balances.find(balance => balance.currency === currency)?.available ?? 0);

    return {base: availableOf(pair.base), counter: availableOf(pair.counter)};
  }

  /**
   * Places a LIMIT order.
   * @see https://www.investopedia.com/terms/l/limitorder.asp
   */
  async placeLimitOrder(
    pair: TradingPair,
    options: Omit<LimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingLimitOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      price: options.price,
      side: options.side,
      size: options.size,
      sizeInCounter: false,
      type: OrderType.LIMIT,
    });
  }

  /**
   * Places a MARKET order.
   * @see https://www.investopedia.com/terms/m/marketorder.asp
   */
  async placeMarketOrder(pair: TradingPair, options: Omit<MarketOrderOptions, 'type'>): Promise<PendingMarketOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      side: options.side,
      size: options.size,
      sizeInCounter: options.sizeInCounter,
      type: OrderType.MARKET,
    });
  }

  /**
   * Places a STOP order: the protective exit of a position, which rests until the market reaches
   * `stopPrice` and then takes whatever price is available. It is filled in a fast decline, at an
   * unknown price — which is the point, since the alternative is holding the decline.
   *
   * @see https://www.investopedia.com/terms/s/stoporder.asp
   */
  async placeStopOrder(
    pair: TradingPair,
    options: Omit<StopOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      side: options.side,
      size: options.size,
      sizeInCounter: false,
      stopPrice: options.stopPrice,
      type: OrderType.STOP,
    });
  }

  /**
   * Places a STOP LIMIT order: like {@link placeStopOrder}, but the triggered order carries a
   * limit, so it cannot fill below `price`. A market that gaps through both prices leaves it
   * unfilled and the position unprotected, so it buys price certainty with execution risk.
   *
   * @see https://www.investopedia.com/terms/s/stop-limitorder.asp
   */
  async placeStopLimitOrder(
    pair: TradingPair,
    options: Omit<StopLimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopLimitOrder> {
    return this.placeOrder(pair, {
      ...this.#clientOrderIdOf(options),
      price: options.price,
      side: options.side,
      size: options.size,
      sizeInCounter: false,
      stopPrice: options.stopPrice,
      type: OrderType.STOP_LIMIT,
    });
  }

  #clientOrderIdOf(options: {clientOrderId?: string}) {
    return acceptedClientOrderId(options, {
      maxLength: this.clientOrderIdMaxLength,
      name: this.getName(),
      supported: this.supportsClientOrderIds,
    });
  }

  /**
   * Re-places a resting protective stop at new prices, keeping the side and size of the order it
   * replaces so a move cannot quietly change what is protected. A venue that caps the decimals of a
   * size may accept a slightly smaller one, so the returned order reports the size actually resting.
   *
   * Cancel and re-place, restoring the original if the venue refuses the replacement. When the
   * answer is lost, the replacement might already be working and restoring would risk two stops.
   * A venue with an atomic replace should override this to avoid the gap in protection.
   */
  async replaceStopOrder(
    pair: TradingPair,
    resting: PendingStopLimitOrder | PendingStopOrder,
    prices: {price: string; stopPrice: string}
  ): Promise<PendingStopLimitOrder> {
    return replaceStopOrder(this, pair, resting, prices);
  }
}
