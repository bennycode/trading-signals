import Big from 'big.js';
import {describe, expect, it, vi, beforeEach} from 'vitest';
import {z} from 'zod';
import {TradingPair} from '@typedtrader/market-data';
import {OrderPosition, OrderSide, OrderType} from '../Broker.js';
import {
  AlpacaAssetClass,
  AlpacaOrderSide,
  AlpacaOrderStatus,
  AlpacaOrderType,
  TimeInForce,
} from './api/schema/OrderSchema.js';
import type {Order} from './api/schema/OrderSchema.js';
import {PositionSide} from './api/schema/PositionSchema.js';
import {TradeUpdateEvent} from './api/schema/TradingStreamSchema.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';
import type {subscribeToTradeUpdates} from './AlpacaTradingWebSocket.js';

// Shared mock references
const mockMethods = {
  deleteOrder: vi.fn(),
  getAccount: vi.fn(),
  getAssets: vi.fn(),
  getClock: vi.fn(),
  getCryptoBars: vi.fn(),
  getCryptoBarsLatest: vi.fn().mockResolvedValue({bars: {}}),
  getOpenOrderCommitments: vi.fn<AlpacaAPI['getOpenOrderCommitments']>(),
  getOrderByClientOrderId: vi.fn<AlpacaAPI['getOrderByClientOrderId']>(),
  getOrders: vi.fn(),
  getPositions: vi.fn(),
  getStockBars: vi.fn(),
  getStockBarsLatest: vi.fn(),
  patchOrder: vi.fn(),
  postOrder: vi.fn(),
};

vi.mock(import('./api/AlpacaAPI.js'), () => ({
  AlpacaAPI: class {
    deleteOrder = mockMethods.deleteOrder;
    getAccount = mockMethods.getAccount;
    getAssets = mockMethods.getAssets;
    getClock = mockMethods.getClock;
    getCryptoBars = mockMethods.getCryptoBars;
    getCryptoBarsLatest = mockMethods.getCryptoBarsLatest;
    getOrders = mockMethods.getOrders;
    getPositions = mockMethods.getPositions;
    patchOrder = mockMethods.patchOrder;
    getStockBars = mockMethods.getStockBars;
    getStockBarsLatest = mockMethods.getStockBarsLatest;
    postOrder = mockMethods.postOrder;
    getOrderByClientOrderId = mockMethods.getOrderByClientOrderId;
    getOpenOrderCommitments = mockMethods.getOpenOrderCommitments;
  } as unknown as typeof AlpacaAPI,
}));

vi.mock(import('./AlpacaWebSocket.js'));

const unsubscribe = vi.fn();
const subscribe = vi
  .fn<typeof subscribeToTradeUpdates>()
  .mockImplementation(() => ({ready: Promise.resolve(), unsubscribe}));

vi.mock(import('./AlpacaTradingWebSocket.js'), () => ({subscribeToTradeUpdates: subscribe}));

// Import after mocking
const {AlpacaBroker} = await import('./AlpacaBroker.js');
const {AlpacaMarketData} = await import('./AlpacaMarketData.js');
const {SimplifiedHttpError} = await import('@typedtrader/market-data/http');

describe('AlpacaBroker', {concurrent: false}, () => {
  let exchange: InstanceType<typeof AlpacaBroker>;

  beforeEach(() => {
    vi.clearAllMocks();
    const marketData = new AlpacaMarketData({apiKey: 'test', apiSecret: 'test', usePaperTrading: true});
    exchange = new AlpacaBroker({apiKey: 'test', apiSecret: 'test', marketData, usePaperTrading: true});
    // Default: stock symbol (empty crypto bars)
    mockMethods.getCryptoBarsLatest.mockResolvedValue({bars: {}});
  });

  describe('getFeeRates', () => {
    it('charges no commission on stocks', async () => {
      const fees = await exchange.getFeeRates(new TradingPair('SHOP', 'USD'));

      expect(fees[OrderType.MARKET].toString(), 'Alpaca US equities are commission-free').toBe('0');
      expect(fees[OrderType.LIMIT].toString(), 'Alpaca US equities are commission-free').toBe('0');
    });

    it('charges the maker/taker commission on crypto', async () => {
      mockMethods.getCryptoBarsLatest.mockResolvedValue({bars: {'BTC/USD': {c: 100}}});

      const fees = await exchange.getFeeRates(new TradingPair('BTC', 'USD'));

      expect(fees[OrderType.MARKET]).toEqual(new Big(0.0025));
      expect(fees[OrderType.LIMIT]).toEqual(new Big(0.0015));
    });
  });

  describe('estimateFee', () => {
    it('does not predict a commission for a stock market order', async () => {
      const estimate = await exchange.estimateFee(new TradingPair('F', 'USD'), OrderType.MARKET, new Big('13.825'));

      expect(
        estimate.commission.toString(),
        'a commission-free stock must not be predicted to cost the crypto taker rate'
      ).toBe('0');
      expect(estimate.total.toString(), 'no commission and no currency conversion leaves nothing to pay').toBe('0');
    });

    it('predicts the taker commission for a crypto market order', async () => {
      mockMethods.getCryptoBarsLatest.mockResolvedValue({bars: {'BTC/USD': {c: 100}}});

      const estimate = await exchange.estimateFee(new TradingPair('BTC', 'USD'), OrderType.MARKET, new Big('1000'));

      expect(estimate.commission.toString(), '1000 USD at the 0.25% taker rate').toBe('2.5');
      expect(estimate.feeAsset, 'the fee is debited in the counter currency').toBe('USD');
    });
  });

  describe('listOpenOrders', () => {
    it('lists the orders of every instrument under its own pair', async () => {
      const resting = {
        client_order_id: 'client',
        limit_price: '10',
        notional: null,
        qty: '1',
        side: AlpacaOrderSide.BUY,
        stop_price: null,
        type: 'limit',
      };
      mockMethods.getOrders.mockResolvedValue([
        {...resting, asset_class: AlpacaAssetClass.US_EQUITY, id: 'a', symbol: 'NET'},
        {...resting, asset_class: AlpacaAssetClass.CRYPTO, id: 'b', symbol: 'BTC/USD'},
      ]);

      const orders = await exchange.listOpenOrders();

      expect(orders.map(order => [order.id, order.pair.asString('/')])).toEqual([
        ['a', 'NET/USD'],
        ['b', 'BTC/USD'],
      ]);
      expect(mockMethods.getOrders, 'Alpaca returns only 50 orders unless asked for more').toHaveBeenCalledWith({
        limit: 500,
        status: 'open',
      });
    });
  });

  describe('listHoldings', () => {
    it('values positions, naming a coin without its dollar suffix', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {
          asset_class: 'us_equity',
          cost_basis: '-300',
          market_value: '-270',
          qty: '-3',
          side: PositionSide.SHORT,
          symbol: 'SHOP',
        },
        {
          asset_class: 'crypto',
          cost_basis: '50',
          market_value: '60',
          qty: '0.001',
          side: PositionSide.LONG,
          symbol: 'BTCUSD',
        },
      ]);

      expect(await exchange.listHoldings()).toEqual([
        {costBasis: '-300', currency: 'USD', position: OrderPosition.SHORT, size: '3', symbol: 'SHOP', value: '-270'},
        {costBasis: '50', currency: 'USD', position: OrderPosition.LONG, size: '0.001', symbol: 'BTC', value: '60'},
      ]);
    });
  });

  describe('listBalances', () => {
    beforeEach(() => {
      mockMethods.getOpenOrderCommitments.mockResolvedValue([]);
    });

    it('holds the cash that open buy orders have spoken for', async () => {
      mockMethods.getPositions.mockResolvedValue([]);
      mockMethods.getAccount.mockResolvedValue({cash: '1000', currency: 'USD', last_equity: '1000'});
      const resting = {
        asset_class: AlpacaAssetClass.US_EQUITY,
        filled_avg_price: null,
        filled_qty: '0',
        limit_price: null,
        notional: null,
        qty: null,
        stop_price: null,
      };
      mockMethods.getOpenOrderCommitments.mockResolvedValue([
        {...resting, limit_price: '1', qty: '100', side: AlpacaOrderSide.BUY},
        {...resting, filled_avg_price: '50', filled_qty: '1', limit_price: '50', qty: '3', side: AlpacaOrderSide.BUY},
        {...resting, filled_avg_price: '40', filled_qty: '2', notional: '200', side: AlpacaOrderSide.BUY},
        {...resting, asset_class: AlpacaAssetClass.US_OPTION, limit_price: '0.5', qty: '2', side: AlpacaOrderSide.BUY},
        {...resting, limit_price: '500', qty: '5', side: AlpacaOrderSide.SELL},
        {...resting, qty: '7', side: AlpacaOrderSide.BUY},
      ]);

      const [cash] = await exchange.listBalances();

      expect(
        cash,
        '100 at 1, the 2 unfilled at 50, the 120 of cash not yet spent and 2 option contracts of 100 at 0.5; a sell raises cash, and a market buy names no price'
      ).toEqual({available: '580', currency: 'USD', hold: '420', position: OrderPosition.LONG});
    });

    it('counts the cash of an order of a kind it never trades, rather than failing the read', async () => {
      mockMethods.getPositions.mockResolvedValue([]);
      mockMethods.getAccount.mockResolvedValue({cash: '1000', currency: 'USD', last_equity: '1000'});
      mockMethods.getOpenOrderCommitments.mockResolvedValue([
        {
          asset_class: 'event_contract',
          filled_avg_price: null,
          filled_qty: '0',
          limit_price: '0.4',
          notional: null,
          qty: '100',
          side: AlpacaOrderSide.BUY,
          stop_price: null,
        },
      ]);

      const [cash] = await exchange.listBalances();

      expect(cash?.hold).toBe('40');
    });

    it('holds nothing out of a margin debit', async () => {
      mockMethods.getPositions.mockResolvedValue([]);
      mockMethods.getAccount.mockResolvedValue({cash: '-500', currency: 'USD', last_equity: '1000'});
      mockMethods.getOpenOrderCommitments.mockResolvedValue([
        {
          asset_class: AlpacaAssetClass.US_EQUITY,
          filled_avg_price: null,
          filled_qty: '0',
          limit_price: '1',
          notional: null,
          qty: '100',
          side: AlpacaOrderSide.BUY,
          stop_price: null,
        },
      ]);

      const [cash] = await exchange.listBalances();

      expect(cash).toEqual({available: '0', currency: 'USD', hold: '0', position: OrderPosition.LONG});
    });

    it('returns positions and account cash', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {asset_class: 'us_equity', qty: '3', side: PositionSide.LONG, symbol: 'SHOP'},
      ]);
      mockMethods.getAccount.mockResolvedValue({cash: '500.50', currency: 'USD', last_equity: '30000'});

      const balances = await exchange.listBalances();

      expect(balances).toHaveLength(2);
      expect(balances[0]).toEqual({available: '3', currency: 'SHOP', hold: '0', position: OrderPosition.LONG});
      expect(balances[1]).toEqual({
        available: '500.5',
        currency: 'USD',
        hold: '0',
        position: OrderPosition.LONG,
      });
    });

    it('trims crypto USD suffix from symbol', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {asset_class: 'crypto', qty: '100', side: PositionSide.LONG, symbol: 'USDTUSD'},
      ]);
      mockMethods.getAccount.mockResolvedValue({cash: '0', currency: 'USD', last_equity: '30000'});

      const balances = await exchange.listBalances();
      expect(balances[0]?.currency).toBe('USDT');
    });

    it('uses absolute values for SHORT positions', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {asset_class: 'us_equity', qty: '-3', side: PositionSide.SHORT, symbol: 'TSLA'},
      ]);
      mockMethods.getAccount.mockResolvedValue({cash: '0', currency: 'USD', last_equity: '30000'});

      const balances = await exchange.listBalances();
      expect(balances[0]).toEqual({
        available: '3',
        currency: 'TSLA',
        hold: '0',
        position: OrderPosition.SHORT,
      });
    });

    it('throws an error when Alpaca returns an unknown position side', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {asset_class: 'us_equity', qty: '3', side: 'unknown', symbol: 'SHOP'},
      ]);
      mockMethods.getAccount.mockResolvedValue({cash: '0', currency: 'USD', last_equity: '30000'});

      await expect(exchange.listBalances()).rejects.toThrow();
    });
  });

  describe('getFills', () => {
    it('returns only filled orders mapped to Fill', async () => {
      const filledOrder = {
        asset_class: AlpacaAssetClass.US_EQUITY,
        created_at: '2023-08-21T15:57:26.195019Z',
        filled_avg_price: '53.05',
        filled_qty: '3',
        id: 'order-1',
        side: AlpacaOrderSide.BUY,
        status: AlpacaOrderStatus.FILLED,
      };

      const canceledOrder = {
        ...filledOrder,
        filled_avg_price: null,
        filled_qty: '0',
        id: 'order-2',
        status: AlpacaOrderStatus.CANCELED,
      };

      mockMethods.getOrders.mockResolvedValue([filledOrder, canceledOrder]);

      const pair = new TradingPair('SHOP', 'USD');
      const fills = await exchange.getFills(pair);

      expect(fills).toHaveLength(1);
      expect(fills[0]?.order_id).toBe('order-1');
      expect(fills[0]?.price).toBe('53.05');
      expect(fills[0]?.side).toBe(OrderSide.BUY);
    });
  });

  describe('getFillByOrderId', () => {
    it('returns undefined when no matching fill is found', async () => {
      mockMethods.getOrders.mockResolvedValue([]);

      const pair = new TradingPair('SHOP', 'USD');
      const fill = await exchange.getFillByOrderId(pair, 'nonexistent');
      expect(fill).toBeUndefined();
    });
  });

  describe('getTradingRules', () => {
    it('returns crypto trading rules with exchange-provided values', async () => {
      mockMethods.getCryptoBarsLatest.mockResolvedValue({
        bars: {'BTC/USD': {c: 1, h: 1, l: 1, n: 1, o: 1, t: '', v: 1, vw: 1}},
      });
      mockMethods.getAssets.mockResolvedValue([
        {
          class: 'crypto',
          min_order_size: '0.0001',
          min_trade_increment: '0.0001',
          price_increment: '0.01',
          symbol: 'BTC/USD',
        },
      ]);

      const pair = new TradingPair('BTC', 'USD');
      const rules = await exchange.getTradingRules(pair);

      expect(rules.base_min_size).toBe('0.0001');
      expect(rules.base_increment).toBe('0.0001');
      expect(rules.counter_increment).toBe('0.01');
      expect(rules.counter_min_size).toBe('1');
    });

    it('returns stock trading rules with hardcoded defaults', async () => {
      mockMethods.getAssets.mockResolvedValue([{class: 'us_equity', symbol: 'SHOP'}]);

      const pair = new TradingPair('SHOP', 'USD');
      const rules = await exchange.getTradingRules(pair);

      expect(rules.base_min_size).toBe('0.000000001');
      expect(rules.base_increment).toBe('0.000000001');
      expect(rules.counter_increment).toBe('0.01');
    });

    it('refuses a stock named in another currency, since Alpaca trades it in dollars', async () => {
      mockMethods.getAssets.mockResolvedValue([{class: 'us_equity', symbol: 'AAPL'}]);

      await expect(exchange.getTradingRules(new TradingPair('AAPL', 'EUR'))).rejects.toThrowError(
        'Alpaca trades "AAPL" in USD, not "EUR".'
      );
    });

    it('throws when asset is not found', async () => {
      mockMethods.getAssets.mockResolvedValue([]);

      const pair = new TradingPair('UNKNOWN', 'USD');
      await expect(exchange.getTradingRules(pair)).rejects.toThrowError(
        'Could not find trading rules for symbol "UNKNOWN" of asset class "us_equity".'
      );
    });
  });

  describe('placeOrder', () => {
    const isUuid = (value: string) => z.uuid({version: 'v4'}).safeParse(value).success;
    const uuidMatcher: unknown = expect.toSatisfy(isUuid);

    it('places a stock MARKET BUY order with notional amount', async () => {
      mockMethods.postOrder.mockResolvedValue({
        id: 'order-123',
        notional: '200',
        qty: null,
        side: AlpacaOrderSide.BUY,
        type: AlpacaOrderType.MARKET,
      });

      const pair = new TradingPair('SHOP', 'USD');
      const order = await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '200',
        sizeInCounter: true,
      });

      expect(order.type).toBe(OrderType.MARKET);
      expect(order.id).toBe('order-123');
      expect(order.size).toBe('200');
      expect(mockMethods.postOrder).toHaveBeenCalledWith({
        client_order_id: uuidMatcher,
        notional: '200',
        side: 'buy',
        symbol: 'SHOP',
        time_in_force: 'day',
        type: 'market',
      });
    });

    it('sends the client order id its caller chose, and reports it back', async () => {
      const accepted = {
        asset_class: AlpacaAssetClass.US_EQUITY,
        asset_id: 'b0b6dd9d-8b9b-48a9-ba46-b9d54906e415',
        canceled_at: null,
        client_order_id: 'momentum:AAPL:buy:2026-12',
        created_at: '2026-12-01T15:00:00Z',
        expired_at: null,
        extended_hours: true,
        failed_at: null,
        filled_at: null,
        filled_avg_price: null,
        filled_qty: '0',
        id: 'order-789',
        legs: null,
        limit_price: '100',
        notional: null,
        qty: '5',
        replaced_at: null,
        replaced_by: null,
        replaces: null,
        side: AlpacaOrderSide.BUY,
        status: AlpacaOrderStatus.NEW,
        stop_price: null,
        submitted_at: '2026-12-01T15:00:00Z',
        symbol: 'AAPL',
        time_in_force: TimeInForce.GTC,
        type: AlpacaOrderType.LIMIT,
        updated_at: '2026-12-01T15:00:00Z',
      } satisfies Order;
      mockMethods.postOrder.mockResolvedValue(accepted);

      const order = await exchange.placeLimitOrder(new TradingPair('AAPL', 'USD'), {
        clientOrderId: 'momentum:AAPL:buy:2026-12',
        price: '100',
        side: OrderSide.BUY,
        size: '5',
      });

      expect(mockMethods.postOrder.mock.calls[0]?.[0]).toMatchObject({client_order_id: 'momentum:AAPL:buy:2026-12'});
      expect(order.clientOrderId, 'whoever placed it recognises the order by the id it chose').toBe(
        'momentum:AAPL:buy:2026-12'
      );
    });

    it('refuses a client order id longer than Alpaca accepts, before sending it', async () => {
      await expect(
        exchange.placeLimitOrder(new TradingPair('AAPL', 'USD'), {
          clientOrderId: 'x'.repeat(129),
          price: '100',
          side: OrderSide.BUY,
          size: '5',
        })
      ).rejects.toThrow('longer than the 128 characters');
      expect(mockMethods.postOrder).not.toHaveBeenCalled();
    });

    it('finds the order placed under a client id, and says when there is none', async () => {
      const filled = {
        asset_class: AlpacaAssetClass.US_EQUITY,
        asset_id: 'b0b6dd9d-8b9b-48a9-ba46-b9d54906e415',
        canceled_at: null,
        client_order_id: 'momentum:AAPL:buy:2026-12',
        created_at: '2026-12-01T15:00:00Z',
        expired_at: null,
        extended_hours: false,
        failed_at: null,
        filled_at: '2026-12-01T15:00:01Z',
        filled_avg_price: '100',
        filled_qty: '5',
        id: 'order-789',
        legs: null,
        limit_price: null,
        notional: null,
        qty: '5',
        replaced_at: null,
        replaced_by: null,
        replaces: null,
        side: AlpacaOrderSide.BUY,
        status: AlpacaOrderStatus.FILLED,
        stop_price: null,
        submitted_at: '2026-12-01T15:00:00Z',
        symbol: 'AAPL',
        time_in_force: TimeInForce.DAY,
        type: AlpacaOrderType.MARKET,
        updated_at: '2026-12-01T15:00:01Z',
      } satisfies Order;
      const aapl = new TradingPair('AAPL', 'USD');
      mockMethods.getOrderByClientOrderId
        .mockResolvedValueOnce(filled)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(filled);

      expect(
        await exchange.findOrderByClientId(aapl, 'momentum:AAPL:buy:2026-12'),
        'a placement whose answer was lost turns out to have filled'
      ).toEqual({filledSize: '5', kind: 'closed', orderId: 'order-789'});
      expect(await exchange.findOrderByClientId(aapl, 'never-sent')).toBeUndefined();
      mockMethods.getOrderByClientOrderId.mockResolvedValueOnce({...filled, status: AlpacaOrderStatus.CALCULATED});
      expect(
        (await exchange.findOrderByClientId(aapl, 'momentum:AAPL:buy:2026-12'))?.kind,
        'filled in full and only settling, so nothing more will fill'
      ).toBe('closed');
      await expect(
        exchange.findOrderByClientId(new TradingPair('MSFT', 'USD'), 'momentum:AAPL:buy:2026-12'),
        'Alpaca looks ids up account-wide, so an AAPL fill must not be reported as MSFT'
      ).rejects.toThrow('belongs to an order for AAPL/USD');
    });

    it('places a stock LIMIT SELL order with gtc for whole shares', async () => {
      mockMethods.postOrder.mockResolvedValue({
        id: 'order-456',
        limit_price: '100',
        notional: null,
        qty: '5',
        side: AlpacaOrderSide.SELL,
        type: AlpacaOrderType.LIMIT,
      });

      const pair = new TradingPair('SHOP', 'USD');
      const order = await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.SELL,
        size: '5',
      });

      expect(order.type).toBe(OrderType.LIMIT);
      expect(order.id).toBe('order-456');
      expect(mockMethods.postOrder).toHaveBeenCalledWith({
        client_order_id: uuidMatcher,
        limit_price: '100',
        qty: '5',
        side: 'sell',
        symbol: 'SHOP',
        time_in_force: 'gtc',
        type: 'limit',
      });
    });

    it('places a stock LIMIT SELL order with day and extended hours for fractional shares', async () => {
      mockMethods.postOrder.mockResolvedValue({
        id: 'order-frac',
        limit_price: '100',
        notional: null,
        qty: '5.5',
        side: AlpacaOrderSide.SELL,
        type: AlpacaOrderType.LIMIT,
      });

      const pair = new TradingPair('SHOP', 'USD');
      const order = await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.SELL,
        size: '5.5',
      });

      expect(order.type).toBe(OrderType.LIMIT);
      expect(order.id).toBe('order-frac');
      expect(mockMethods.postOrder).toHaveBeenCalledWith({
        client_order_id: uuidMatcher,
        extended_hours: true,
        limit_price: '100',
        qty: '5.5',
        side: 'sell',
        symbol: 'SHOP',
        time_in_force: 'day',
        type: 'limit',
      });
    });

    it('uses gtc time_in_force for crypto orders', async () => {
      mockMethods.getCryptoBarsLatest.mockResolvedValue({
        bars: {'BTC/USD': {c: 1, h: 1, l: 1, n: 1, o: 1, t: '', v: 1, vw: 1}},
      });
      mockMethods.postOrder.mockResolvedValue({
        id: 'order-789',
        notional: '100',
        qty: null,
        side: AlpacaOrderSide.BUY,
        type: AlpacaOrderType.MARKET,
      });

      const pair = new TradingPair('BTC', 'USD');
      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '100',
        sizeInCounter: true,
      });

      expect(mockMethods.postOrder).toHaveBeenCalledWith({
        client_order_id: uuidMatcher,
        notional: '100',
        side: 'buy',
        symbol: 'BTC/USD',
        time_in_force: 'gtc',
        type: 'market',
      });
    });

    it('sends a fresh client_order_id (UUID) with every placement so operators can reconcile failed submissions', async () => {
      mockMethods.postOrder.mockResolvedValue({
        id: 'order-123',
        notional: '200',
        qty: null,
        side: AlpacaOrderSide.BUY,
        type: AlpacaOrderType.MARKET,
      });

      const pair = new TradingPair('SHOP', 'USD');
      const options = {side: OrderSide.BUY, size: '200', sizeInCounter: true} as const;
      await exchange.placeMarketOrder(pair, options);
      await exchange.placeMarketOrder(pair, options);

      const clientOrderIds = mockMethods.postOrder.mock.calls.map(call => {
        const [params] = call as Parameters<AlpacaAPI['postOrder']>;
        return params.client_order_id;
      });
      expect(clientOrderIds).toHaveLength(2);
      for (const clientOrderId of clientOrderIds) {
        expect(clientOrderId).toSatisfy(isUuid);
      }
      expect(new Set(clientOrderIds).size).toBe(2);
    });
  });

  describe('replaceStopOrder', () => {
    const pair = new TradingPair('SHOP', 'USD');

    it('patches a resting stop-limit in place', async () => {
      mockMethods.patchOrder.mockResolvedValue({
        id: 'order-new',
        limit_price: '95',
        qty: '5',
        side: AlpacaOrderSide.SELL,
        stop_price: '100',
        type: AlpacaOrderType.STOP_LIMIT,
      });

      const replacement = await exchange.replaceStopOrder(
        pair,
        {
          id: 'order-old',
          pair,
          price: '90',
          side: OrderSide.SELL,
          size: '5',
          stopPrice: '95',
          type: OrderType.STOP_LIMIT,
        },
        {price: '95', stopPrice: '100'}
      );

      expect(replacement.stopPrice).toBe('100');
      expect(mockMethods.patchOrder).toHaveBeenCalledWith('order-old', {limit_price: '95', stop_price: '100'});
      expect(
        mockMethods.deleteOrder,
        'an atomic patch must not cancel the stop, which would leave the position bare'
      ).not.toHaveBeenCalled();
    });

    it('cancels and re-places a plain stop, which no patch can turn into a stop-limit', async () => {
      mockMethods.deleteOrder.mockResolvedValue(undefined);
      mockMethods.postOrder.mockResolvedValue({
        id: 'order-new',
        limit_price: '95',
        notional: null,
        qty: '5',
        side: AlpacaOrderSide.SELL,
        stop_price: '100',
        type: AlpacaOrderType.STOP_LIMIT,
      });

      const replacement = await exchange.replaceStopOrder(
        pair,
        {id: 'order-old', pair, side: OrderSide.SELL, size: '5', stopPrice: '95', type: OrderType.STOP},
        {price: '95', stopPrice: '100'}
      );

      expect(replacement.type).toBe(OrderType.STOP_LIMIT);
      expect(
        mockMethods.patchOrder,
        'Alpaca rejects a limit price on a stop order (42210000), so the patch must not be attempted'
      ).not.toHaveBeenCalled();
      expect(mockMethods.deleteOrder).toHaveBeenCalledWith('order-old');
      expect(mockMethods.postOrder).toHaveBeenCalledWith(
        expect.objectContaining({limit_price: '95', qty: '5', side: 'sell', stop_price: '100', type: 'stop_limit'})
      );
    });
  });

  describe('cancelOpenOrders', () => {
    it('cancels all open orders for a pair', async () => {
      mockMethods.getOrders.mockResolvedValue([{id: 'open-1'}, {id: 'open-2'}]);
      mockMethods.deleteOrder.mockResolvedValue(undefined);

      const pair = new TradingPair('SHOP', 'USD');
      const canceledIds = await exchange.cancelOpenOrders(pair);

      expect(canceledIds).toEqual(['open-1', 'open-2']);
      expect(mockMethods.deleteOrder).toHaveBeenCalledTimes(2);
      expect(mockMethods.deleteOrder).toHaveBeenCalledWith('open-1');
      expect(mockMethods.deleteOrder).toHaveBeenCalledWith('open-2');
    });

    it('ignores orders that filled between fetching and canceling them', async () => {
      mockMethods.getOrders.mockResolvedValue([{id: 'open-1'}]);
      mockMethods.deleteOrder.mockRejectedValue(
        new SimplifiedHttpError({
          data: {code: 42210000, message: 'order is already in "filled" state'},
          status: 422,
        })
      );

      const pair = new TradingPair('SHOP', 'USD');
      const canceledIds = await exchange.cancelOpenOrders(pair);

      expect(canceledIds).toEqual(['open-1']);
    });

    it('rethrows unexpected cancellation errors', async () => {
      mockMethods.getOrders.mockResolvedValue([{id: 'open-1'}]);
      mockMethods.deleteOrder.mockRejectedValue(
        new SimplifiedHttpError({data: {message: 'internal server error'}, status: 500})
      );

      const pair = new TradingPair('SHOP', 'USD');

      await expect(exchange.cancelOpenOrders(pair)).rejects.toThrow('500 Unknown Error');
    });
  });

  describe('watchOrders', () => {
    it('returns a topic ID and establishes a trading stream connection', async () => {
      const topicId = await exchange.watchOrders();

      expect(topicId).toBeDefined();
      expect(subscribe).toHaveBeenCalledWith(
        {apiKey: 'test', apiSecret: 'test', usePaperTrading: true},
        expect.any(Function)
      );
    });

    it('registers each watch independently', async () => {
      await exchange.watchOrders();
      await exchange.watchOrders();

      expect(subscribe).toHaveBeenCalledTimes(2);
    });

    it('emits Fill on fill events', async () => {
      const topicId = await exchange.watchOrders();

      const fillHandler = vi.fn();
      exchange.on(topicId, fillHandler);

      // Get the registered callback and simulate a fill event
      const registeredCb = subscribe.mock.calls[0]?.[1];
      if (typeof registeredCb !== 'function') {
        throw new Error('No trade-update callback was registered');
      }
      registeredCb({
        event: TradeUpdateEvent.FILL,
        order: {
          asset_class: AlpacaAssetClass.US_EQUITY,
          asset_id: 'test-asset',
          canceled_at: null,
          client_order_id: 'test-client',
          created_at: '2025-01-15T14:30:00.000Z',
          expired_at: null,
          extended_hours: false,
          failed_at: null,
          filled_at: '2025-01-15T14:30:01.123Z',
          filled_avg_price: '150.25',
          filled_qty: '10',
          id: 'order-fill-1',
          legs: null,
          limit_price: null,
          notional: null,
          qty: '10',
          replaced_at: null,
          replaced_by: null,
          replaces: null,
          side: AlpacaOrderSide.BUY,
          status: AlpacaOrderStatus.FILLED,
          stop_price: null,
          submitted_at: '2025-01-15T14:30:00.001Z',
          symbol: 'AAPL',
          time_in_force: 'day',
          type: AlpacaOrderType.MARKET,
          updated_at: '2025-01-15T14:30:01.123Z',
        },
        price: '150.25',
        qty: '10',
        timestamp: '2025-01-15T14:30:01.123Z',
      });

      expect(fillHandler).toHaveBeenCalledTimes(1);
      expect(fillHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          order_id: 'order-fill-1',
          price: '150.25',
          side: OrderSide.BUY,
          size: '10',
        })
      );
    });

    it('does not emit on non-fill events', async () => {
      const topicId = await exchange.watchOrders();

      const fillHandler = vi.fn();
      exchange.on(topicId, fillHandler);

      const registeredCb = subscribe.mock.calls[0]?.[1];
      if (typeof registeredCb !== 'function') {
        throw new Error('No trade-update callback was registered');
      }
      registeredCb({
        event: TradeUpdateEvent.NEW,
        order: {
          asset_class: AlpacaAssetClass.US_EQUITY,
          asset_id: 'test-asset',
          canceled_at: null,
          client_order_id: 'test-client',
          created_at: '2025-01-15T14:30:00.000Z',
          expired_at: null,
          extended_hours: false,
          failed_at: null,
          filled_at: null,
          filled_avg_price: null,
          filled_qty: '0',
          id: 'order-new-1',
          legs: null,
          limit_price: '150',
          notional: null,
          qty: '10',
          replaced_at: null,
          replaced_by: null,
          replaces: null,
          side: AlpacaOrderSide.BUY,
          status: 'new',
          stop_price: null,
          submitted_at: '2025-01-15T14:30:00.001Z',
          symbol: 'AAPL',
          time_in_force: 'day',
          type: AlpacaOrderType.LIMIT,
          updated_at: '2025-01-15T14:30:00.001Z',
        },
      });

      expect(fillHandler).not.toHaveBeenCalled();
    });
  });

  describe('unwatchOrders', () => {
    it('removes the listener and cleans up', async () => {
      const topicId = await exchange.watchOrders();
      exchange.unwatchOrders(topicId);

      exchange.unwatchOrders(topicId);
      expect(unsubscribe).toHaveBeenCalledOnce();
    });
  });

  describe('disconnect', () => {
    it('cleans up trading stream connection', async () => {
      await exchange.watchOrders();
      exchange.disconnect();

      exchange.disconnect();
      expect(unsubscribe).toHaveBeenCalledOnce();
    });
  });
});
