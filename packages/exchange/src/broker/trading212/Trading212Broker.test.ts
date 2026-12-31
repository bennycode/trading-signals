import {beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest';
import Big from 'big.js';
import {ms} from 'ms';
import {AmbiguousOrderError} from '../AmbiguousOrderError.js';
import {OrderPosition, OrderSide, OrderType, type Candle} from '../Broker.js';
import {TradingPair} from '../TradingPair.js';
import {MarketDataSource} from '../MarketDataSource.js';
import type {Trading212API} from './api/Trading212API.js';
import {Trading212OrderStatus} from './api/schema/OrderSchema.js';

// Shared mock references
const mockMethods = {
  getAccountCash: vi.fn(),
  getAccountInfo: vi.fn<Trading212API['getAccountInfo']>(),
  getEquityPositions: vi.fn<Trading212API['getEquityPositions']>(),
  getHistoryOrdersPage: vi.fn<Trading212API['getHistoryOrdersPage']>(),
  getInstruments: vi.fn<Trading212API['getInstruments']>(),
  getOrders: vi.fn<Trading212API['getOrders']>(),
  getPositions: vi.fn<Trading212API['getPositions']>(),
  getTransactions: vi.fn<Trading212API['getTransactions']>(),
  placeLimitOrder: vi.fn<Trading212API['placeLimitOrder']>(),
  placeMarketOrder: vi.fn<Trading212API['placeMarketOrder']>(),
  placeStopLimitOrder: vi.fn<Trading212API['placeStopLimitOrder']>(),
  placeStopOrder: vi.fn<Trading212API['placeStopOrder']>(),
};

vi.mock(import('./api/Trading212API.js'), () => ({
  Trading212API: class {
    getAccountCash = mockMethods.getAccountCash;
    getTransactions = mockMethods.getTransactions;
    getAccountInfo = mockMethods.getAccountInfo;
    getEquityPositions = mockMethods.getEquityPositions;
    getHistoryOrdersPage = mockMethods.getHistoryOrdersPage;
    getPositions = mockMethods.getPositions;
    getInstruments = mockMethods.getInstruments;
    getOrders = mockMethods.getOrders;
    placeLimitOrder = mockMethods.placeLimitOrder;
    placeMarketOrder = mockMethods.placeMarketOrder;
    placeStopOrder = mockMethods.placeStopOrder;
    placeStopLimitOrder = mockMethods.placeStopLimitOrder;
  } as unknown as typeof Trading212API,
}));

// Import after mocking
const {Trading212Broker} = await import('./Trading212Broker.js');
const {SimplifiedHttpError} = await import('../../util/SimplifiedHttpError.js');

/** `verifyCredentials` never touches market data, so every member can stay unimplemented. */
class MarketDataSourceStub extends MarketDataSource {
  async getCandles(): Promise<Candle[]> {
    throw new Error('Not implemented');
  }

  protected override async getNewestCandles(): Promise<Candle[]> {
    throw new Error('Not implemented');
  }

  watchCandles() {
    return Promise.reject<string>(new Error('Not implemented'));
  }

  unwatchCandles(): void {}

  disconnect(): void {}
}

/** Listings named as on Trading212, where a ticker can keep a name the company has since dropped. */
const LISTINGS = [
  {currencyCode: 'USD', name: 'Meta Platforms', shortName: 'META', ticker: 'FB_US_EQ'},
  {currencyCode: 'USD', name: 'Apple', shortName: 'AAPL', ticker: 'AAPL_US_EQ'},
  {currencyCode: 'USD', name: 'AMD', shortName: 'AMD', ticker: 'AMD_US_EQ'},
  {currencyCode: 'USD', name: 'Microsoft', shortName: 'MSFT', ticker: 'MSFT_US_EQ'},
  {currencyCode: 'USD', name: 'Ford', shortName: 'F', ticker: 'F_US_EQ'},
  {currencyCode: 'USD', name: 'Shopify', shortName: 'SHOP', ticker: 'SHOP_US_EQ'},
  {currencyCode: 'CAD', name: 'Shopify', shortName: 'SHOP', ticker: 'SHOP_CA_EQ'},
  {currencyCode: 'GBX', name: 'Rolls-Royce', shortName: 'RR', ticker: 'RRl_EQ'},
].map(listing => ({...listing, addedOn: '2018-07-12T07:10:11.000+03:00', type: 'STOCK' as const}));

describe('Trading212Broker', {concurrent: false}, () => {
  let broker: InstanceType<typeof Trading212Broker>;

  beforeEach(() => {
    vi.clearAllMocks();
    Trading212Broker.forgetInstruments();
    mockMethods.getInstruments.mockResolvedValue(LISTINGS);
    mockMethods.getOrders.mockResolvedValue([]);
    broker = new Trading212Broker({
      apiKey: 'test',
      apiSecret: 'test',
      marketData: new MarketDataSourceStub(),
      usePaperTrading: true,
    });
  });

  describe('getRecentCandlesForPairs', () => {
    it('keys the candles by the pairs asked for, not by the tickers the data source knows them as', async () => {
      const marketData = new MarketDataSourceStub();
      const candles: Candle[] = [];
      const asked = vi.spyOn(marketData, 'getRecentCandlesForPairs').mockResolvedValue(
        new Map([
          ['META/USD', candles],
          ['RRl_EQ/GBX', candles],
        ])
      );
      const withData = new Trading212Broker({apiKey: 'test', apiSecret: 'test', marketData, usePaperTrading: true});

      const bySymbol = await withData.getRecentCandlesForPairs(
        [new TradingPair('FB_US_EQ', 'USD'), new TradingPair('RR', 'GBX')],
        10,
        ms('1d')
      );

      expect(
        asked.mock.calls[0]?.[0].map(pair => pair.asString('/')),
        'a US listing by the symbol it trades under today, a London one by its ticker, since RR in New York is another company'
      ).toEqual(['META/USD', 'RRl_EQ/GBX']);
      expect(bySymbol.get('FB_US_EQ/USD'), 'the caller looks the result up by its own pair').toBe(candles);
    });
  });

  describe('account info', () => {
    it('is read once, since Trading212 answers it only once per 30 seconds', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'USD', id: 1});
      mockMethods.getAccountCash.mockResolvedValue({free: 100});
      mockMethods.getPositions.mockResolvedValue([]);

      await broker.listBalances();
      await broker.listBalances();
      await broker.getFeeRates(new TradingPair('META', 'USD'));

      expect(mockMethods.getAccountInfo).toHaveBeenCalledOnce();
    });

    it('is read again after a read that failed', async () => {
      mockMethods.getAccountInfo
        .mockRejectedValueOnce(new Error('Trading212 is busy'))
        .mockResolvedValue({currencyCode: 'USD', id: 1});

      await expect(broker.getFeeRates(new TradingPair('META', 'USD'))).rejects.toThrow('busy');
      await expect(broker.getFeeRates(new TradingPair('META', 'USD'))).resolves.toBeDefined();
    });
  });

  describe('instrument list', () => {
    it('is fetched once for every broker of an environment, and again once it is old', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const other = new Trading212Broker({
        apiKey: 'other',
        apiSecret: 'other',
        marketData: new MarketDataSourceStub(),
        usePaperTrading: true,
      });
      const live = new Trading212Broker({
        apiKey: 'live',
        apiSecret: 'live',
        marketData: new MarketDataSourceStub(),
        usePaperTrading: false,
      });

      await Promise.all([broker.listInstruments(), other.listInstruments()]);
      expect(mockMethods.getInstruments, 'two brokers of one environment share it').toHaveBeenCalledTimes(1);
      await live.listInstruments();
      expect(mockMethods.getInstruments, 'live lists its own').toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(Trading212Broker.INSTRUMENTS_TTL_MS);
      await other.listInstruments();
      expect(mockMethods.getInstruments, 'new listings and renames are learned of').toHaveBeenCalledTimes(3);
    });

    it('is fetched again after a fetch that failed', async () => {
      mockMethods.getInstruments.mockRejectedValueOnce(new Error('Trading212 is busy'));

      await expect(broker.listInstruments()).rejects.toThrow('busy');
      await expect(broker.listInstruments()).resolves.toEqual(LISTINGS);
    });
  });

  describe('symbols', () => {
    it('trades a renamed company by its symbol, under the ticker Trading212 still lists it as', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'USD', id: 1});
      mockMethods.placeStopOrder.mockResolvedValue({
        creationTime: '2026-09-13T22:00:00.000Z',
        id: 7,
        quantity: -2,
        status: Trading212OrderStatus.NEW,
        stopPrice: 500,
        strategy: 'QUANTITY',
        ticker: 'FB_US_EQ',
        type: 'STOP',
      });

      await broker.placeStopOrder(new TradingPair('META', 'USD'), {side: OrderSide.SELL, size: '2', stopPrice: '500'});

      expect(mockMethods.placeStopOrder.mock.calls[0]?.[0].ticker).toBe('FB_US_EQ');
    });

    it('reports a position under its symbol, as strategies name the pair', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {
          averagePrice: 400,
          currentPrice: 500,
          fxPpl: null,
          initialFillDate: '2026-09-13T22:00:00.000Z',
          maxBuy: null,
          maxSell: 2,
          pieQuantity: 0,
          ppl: 200,
          quantity: 2,
          ticker: 'FB_US_EQ',
        },
      ]);
      mockMethods.getAccountCash.mockResolvedValue({free: 100});
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'USD', id: 1});

      const balances = await broker.listBalances();

      expect(balances.map(balance => balance.currency)).toEqual(['META', 'USD']);
      expect(balances[0]?.price, 'what one share trades at').toEqual({
        amount: '500',
        currency: 'USD',
      });
      expect((await broker.getAvailableBalances(new TradingPair('META', 'USD'))).base.toFixed()).toBe('2');
    });

    it('leaves the shares held in pies out of what can be sold', async () => {
      mockMethods.getPositions.mockResolvedValue([
        {
          averagePrice: 400,
          currentPrice: 500,
          fxPpl: null,
          initialFillDate: '2026-09-13T22:00:00.000Z',
          maxBuy: null,
          maxSell: null,
          pieQuantity: 1.7359974,
          ppl: 200,
          quantity: 320.36823859,
          ticker: 'FB_US_EQ',
        },
      ]);
      mockMethods.getAccountCash.mockResolvedValue({free: 100});
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'USD', id: 1});

      const {base} = await broker.getAvailableBalances(new TradingPair('META', 'USD'));

      expect(base.toFixed()).toBe('318.63224119');
    });

    it('reports fills under symbols once the instrument list is readable, though it was not at first', async () => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      mockMethods.getInstruments.mockRejectedValueOnce(new Error('Trading212 is busy'));
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      mockMethods.getHistoryOrdersPage.mockResolvedValueOnce({items: [], nextPagePath: null});
      const fill = {
        fill: {filledAt: '2026-12-01T15:00:00Z', price: 500, quantity: 2, walletImpact: {currency: 'EUR'}},
        order: {id: 9, status: Trading212OrderStatus.FILLED, ticker: 'FB_US_EQ'},
      };
      mockMethods.getHistoryOrdersPage.mockResolvedValue({items: [fill], nextPagePath: null});
      await broker.getOpenOrders(new TradingPair('META', 'USD')).catch(() => []);
      const heard: string[] = [];
      const topic = await broker.watchOrders(1_000);
      broker.on(topic, (filled: {pair: TradingPair}) => heard.push(filled.pair.asString('/')));

      await vi.advanceTimersByTimeAsync(1_000);

      expect(heard, 'under the name its strategy runs by, in its own currency').toEqual(['META/USD']);
      broker.unwatchOrders(topic);
    });

    it('fails a cancel it cannot translate, rather than report that nothing was open', async () => {
      mockMethods.getInstruments.mockRejectedValue(new Error('403 Forbidden: missing scope metadata'));

      await expect(broker.cancelOpenOrders(new TradingPair('META', 'USD'))).rejects.toThrow('metadata');
    });

    it('polls once per account, but anew for a broker with a new secret', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      mockMethods.getHistoryOrdersPage.mockResolvedValue({items: [], nextPagePath: null});
      const twin = (apiSecret: string) =>
        new Trading212Broker({
          apiKey: 'test',
          apiSecret,
          marketData: new MarketDataSourceStub(),
          usePaperTrading: true,
        });
      const same = twin('test');
      const rekeyed = twin('new secret');

      const topics = await Promise.all([
        broker.watchOrders(1_000),
        same.watchOrders(1_000),
        rekeyed.watchOrders(1_000),
      ]);

      expect(mockMethods.getHistoryOrdersPage, 'one start for the old keys, one for the new').toHaveBeenCalledTimes(2);
      broker.unwatchOrders(topics[0]);
      same.unwatchOrders(topics[1]);
      rekeyed.unwatchOrders(topics[2]);
    });

    it('fails to watch fills with a key that cannot read instrument names, rather than on a later poll', async () => {
      mockMethods.getInstruments.mockRejectedValue(new Error('403 Forbidden: missing scope metadata'));
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      mockMethods.getHistoryOrdersPage.mockResolvedValue({items: [], nextPagePath: null});

      await expect(broker.watchOrders(1_000)).rejects.toThrow('metadata');
    });

    it('finds the open orders of a symbol, and still of the ticker pairs were named by before', async () => {
      mockMethods.getOrders.mockResolvedValue([
        {
          creationTime: '2026-09-13T22:00:00.000Z',
          id: 7,
          quantity: -2,
          status: Trading212OrderStatus.NEW,
          stopPrice: 500,
          strategy: 'QUANTITY',
          ticker: 'FB_US_EQ',
          type: 'STOP',
        },
      ]);

      const bySymbol = await broker.getOpenOrders(new TradingPair('META', 'USD'));
      const byTicker = await broker.getOpenOrders(new TradingPair('FB_US_EQ', 'USD'));

      expect(bySymbol.map(order => order.id)).toEqual(['7']);
      expect(byTicker.map(order => order.id)).toEqual(['7']);
    });
  });

  describe('listOpenOrders', () => {
    it('names each order by its own symbol and currency, without those for an amount of money', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      const resting = {status: Trading212OrderStatus.NEW, stopPrice: 500, strategy: 'QUANTITY', type: 'STOP'} as const;
      mockMethods.getOrders.mockResolvedValue([
        {...resting, id: 7, quantity: -2, ticker: 'FB_US_EQ'},
        {...resting, id: 8, quantity: -1, ticker: 'GONE_EQ'},
        {...resting, id: 9, strategy: 'VALUE', ticker: 'FB_US_EQ', value: 1_000},
      ]);

      const orders = await broker.listOpenOrders();

      expect(
        orders.map(order => [order.id, order.pair.asString('/')]),
        'an instrument no longer listed falls back to its ticker and the account currency'
      ).toEqual([
        ['7', 'META/USD'],
        ['8', 'GONE_EQ/EUR'],
      ]);
    });
  });

  describe('verifyCredentials', () => {
    it('resolves when the authenticated account-cash probe succeeds', async () => {
      mockMethods.getAccountCash.mockResolvedValue({
        blocked: null,
        free: 500.5,
        invested: 0,
        pieCash: 0,
        ppl: 0,
        result: 0,
        total: 500.5,
      });

      await expect(broker.verifyCredentials()).resolves.toBeUndefined();
      expect(mockMethods.getAccountCash).toHaveBeenCalledTimes(1);
    });

    it('rejects when Trading212 denies the credentials', async () => {
      mockMethods.getAccountCash.mockRejectedValue(
        new SimplifiedHttpError({
          data: 'Unauthorized',
          status: 401,
          statusText: 'Unauthorized',
          url: '/api/v0/equity/account/cash',
        })
      );

      const failure = broker.verifyCredentials();

      await expect(failure).rejects.toBeInstanceOf(SimplifiedHttpError);
      await expect(failure).rejects.toMatchObject({status: 401});
    });
  });
  describe('placeOrder', () => {
    it('refuses a client order id it would drop, before reaching the venue', async () => {
      await expect(
        broker.placeMarketOrder(new TradingPair('AAPL_US_EQ', 'USD'), {
          clientOrderId: 'momentum:AAPL:buy:2026-12',
          side: OrderSide.BUY,
          size: '1',
          sizeInCounter: false,
        })
      ).rejects.toThrow('does not keep client order ids');
      expect(
        mockMethods.placeMarketOrder,
        'an order its caller believes cannot be placed twice must not go out without that guarantee'
      ).not.toHaveBeenCalled();
    });

    const LIMIT_PAIR = new TradingPair('AMD_US_EQ', 'USD');
    const INSTRUMENTS = [
      {
        addedOn: '2018-07-12T07:10:11.000+03:00',
        currencyCode: 'USD',
        extendedHours: true,
        name: 'Apple',
        ticker: 'AAPL_US_EQ',
        type: 'STOCK' as const,
      },
      {
        addedOn: '2018-07-12T07:10:10.000+03:00',
        currencyCode: 'GBX',
        extendedHours: false,
        name: 'Rolls-Royce',
        ticker: 'RRl_EQ',
        type: 'STOCK' as const,
      },
    ];
    const ACCEPTED_ORDER = {
      creationTime: '2026-09-13T22:00:00.000Z',
      id: 1,
      limitPrice: 172,
      quantity: 1,
      status: Trading212OrderStatus.CONFIRMED,
      strategy: 'QUANTITY',
      ticker: 'AMD_US_EQ',
      type: 'LIMIT',
      value: null,
    } as const;

    beforeEach(() => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      mockMethods.getInstruments.mockResolvedValue(INSTRUMENTS);
      mockMethods.placeLimitOrder.mockResolvedValue(ACCEPTED_ORDER);
      mockMethods.placeMarketOrder.mockResolvedValue({...ACCEPTED_ORDER, limitPrice: null, type: 'MARKET'});
      mockMethods.placeStopOrder.mockResolvedValue({
        ...ACCEPTED_ORDER,
        limitPrice: null,
        stopPrice: 160,
        type: 'STOP',
      });
      mockMethods.placeStopLimitOrder.mockResolvedValue({...ACCEPTED_ORDER, stopPrice: 160, type: 'STOP_LIMIT'});
    });

    it('spells out GOOD_TILL_CANCEL, which is the only spelling the stop endpoint takes', async () => {
      await broker.placeStopOrder(LIMIT_PAIR, {side: OrderSide.SELL, size: '3', stopPrice: '160'});

      const payload = mockMethods.placeStopOrder.mock.calls[0]?.[0];
      expect(payload, 'the stop endpoint answers "Invalid payload" to the GTC the limit endpoint takes').toEqual({
        quantity: -3,
        stopPrice: 160,
        ticker: 'AMD_US_EQ',
        timeValidity: 'GOOD_TILL_CANCEL',
      });
    });

    it('reports the trigger the venue acknowledged rather than the one that was asked for', async () => {
      mockMethods.placeStopOrder.mockResolvedValue({
        ...ACCEPTED_ORDER,
        limitPrice: null,
        stopPrice: 159.5,
        type: 'STOP',
      });

      const order = await broker.placeStopOrder(LIMIT_PAIR, {side: OrderSide.SELL, size: '3', stopPrice: '160'});

      expect(order.stopPrice, 'a venue that rounds the trigger to a tick moves where the stop actually sits').toBe(
        '159.5'
      );
      expect(order.type).toBe(OrderType.STOP);
    });

    it('leaves a stop replacement unresolved when the acknowledgement omits the trigger', async () => {
      vi.spyOn(broker, 'cancelOrderById').mockResolvedValue(undefined);
      mockMethods.placeStopLimitOrder.mockResolvedValueOnce({...ACCEPTED_ORDER, type: 'STOP_LIMIT'});
      const resting = {
        id: '2',
        pair: LIMIT_PAIR,
        side: OrderSide.SELL,
        size: '3',
        stopPrice: '150',
        type: OrderType.STOP,
      } as const;

      await expect(broker.replaceStopOrder(LIMIT_PAIR, resting, {price: '158', stopPrice: '160'})).rejects.toThrow(
        AmbiguousOrderError
      );
      expect(mockMethods.placeStopLimitOrder).toHaveBeenCalledTimes(1);
      expect(mockMethods.placeStopOrder).not.toHaveBeenCalled();
    });

    it('carries both prices on a stop-limit order', async () => {
      await broker.placeStopLimitOrder(LIMIT_PAIR, {
        price: '158',
        side: OrderSide.SELL,
        size: '3',
        stopPrice: '160',
      });

      const payload = mockMethods.placeStopLimitOrder.mock.calls[0]?.[0];
      expect(payload, 'the trigger and the worst acceptable fill are two separate prices').toEqual({
        limitPrice: 158,
        quantity: -3,
        stopPrice: 160,
        ticker: 'AMD_US_EQ',
        timeValidity: 'GOOD_TILL_CANCEL',
      });
    });

    it('sends a limit order without the field the limit endpoint refuses', async () => {
      await broker.placeLimitOrder(LIMIT_PAIR, {price: '172', side: OrderSide.BUY, size: '1'});

      const payload = mockMethods.placeLimitOrder.mock.calls[0]?.[0];
      expect(payload, 'Trading212 answers "Invalid payload" when extendedHours reaches the limit endpoint').toEqual({
        limitPrice: 172,
        quantity: 1,
        ticker: 'AMD_US_EQ',
        timeValidity: 'DAY',
      });
    });

    it.each([
      {expected: true, ticker: 'AAPL_US_EQ', venue: 'a US listing that reaches the 24/5 venue'},
      {expected: false, ticker: 'RRl_EQ', venue: 'a London listing that does not'},
    ])('sends what the instrument itself says about extended hours: $venue', async ({expected, ticker}) => {
      await broker.placeMarketOrder(new TradingPair(ticker, ticker === 'RRl_EQ' ? 'GBX' : 'USD'), {
        side: OrderSide.SELL,
        size: '2',
        sizeInCounter: false,
      });

      const payload = mockMethods.placeMarketOrder.mock.calls[0]?.[0];
      expect(payload, 'the sign of the quantity is how Trading212 encodes the side').toEqual({
        extendedHours: expected,
        quantity: -2,
        ticker,
      });
    });

    it('leaves the field out for an instrument it does not know', async () => {
      await broker.placeMarketOrder(new TradingPair('MISSING_EQ', 'USD'), {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      const payload = mockMethods.placeMarketOrder.mock.calls[0]?.[0];
      expect(payload, 'an unknown instrument means the default session, not a claim of 24/5 access').toEqual({
        extendedHours: undefined,
        quantity: 1,
        ticker: 'MISSING_EQ',
      });
    });

    it('fetches the instrument list once and reuses it', async () => {
      const pair = new TradingPair('AAPL_US_EQ', 'USD');
      await broker.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});
      await broker.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

      expect(
        mockMethods.getInstruments,
        'Trading212 allows one instrument request per 50 seconds, which no order path should spend twice'
      ).toHaveBeenCalledTimes(1);
    });
  });
  describe('listHoldings', () => {
    it('values positions in the account currency under the symbol strategies use', async () => {
      mockMethods.getEquityPositions.mockResolvedValue([
        {
          currentPrice: 600,
          instrument: {currency: 'USD', ticker: 'FB_US_EQ'},
          quantity: 2.5,
          walletImpact: {currency: 'EUR', currentValue: 1350.5, totalCost: 1400.25},
        },
      ]);

      expect(await broker.listHoldings()).toEqual([
        {
          costBasis: '1400.25',
          currency: 'EUR',
          position: OrderPosition.LONG,
          size: '2.5',
          symbol: 'META',
          value: '1350.5',
        },
      ]);
    });
  });

  describe('getAvailableBalances', () => {
    const msft = new TradingPair('MSFT_US_EQ', 'USD');
    const sap = new TradingPair('SAPd_EQ', 'EUR');
    const msftHeld = {
      averagePrice: 100,
      currentPrice: 100,
      fxPpl: null,
      initialFillDate: '2026-01-01T00:00:00Z',
      maxBuy: null,
      maxSell: null,
      pieQuantity: 0,
      ppl: 0,
      quantity: 3,
      ticker: 'MSFT_US_EQ',
    };
    const nvidia = {
      currentPrice: 200,
      instrument: {currency: 'USD', ticker: 'NVDA_US_EQ'},
      quantity: 10,
      walletImpact: {currency: 'EUR', currentValue: 1600},
    };

    beforeEach(() => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      mockMethods.getAccountCash.mockResolvedValue({
        blocked: 0,
        free: 1000,
        invested: 0,
        pieCash: 0,
        ppl: 0,
        result: 0,
        total: 1000,
      });
      mockMethods.getPositions.mockResolvedValue([]);
    });

    it('counts EUR cash as the dollars it converts to at the rate a held USD position shows', async () => {
      const sapHeld = {
        ...nvidia,
        instrument: {currency: 'EUR', ticker: 'SAPd_EQ'},
        walletImpact: {currency: 'EUR', currentValue: 2000},
      };
      const soldOut = {...nvidia, quantity: 0, walletImpact: {currency: 'EUR', currentValue: 0}};
      mockMethods.getEquityPositions.mockResolvedValue([sapHeld, soldOut, nvidia]);
      mockMethods.getPositions.mockResolvedValue([msftHeld]);

      const {base, counter} = await broker.getAvailableBalances(msft);

      expect(
        counter.toFixed(2),
        '1000 EUR at 2000 USD / 1600 EUR, by the USD position still held, less the conversion fee'
      ).toBe('1248.13');
      expect(base.toFixed()).toBe('3');
      expect(mockMethods.getAccountInfo, 'the account currency is read once').toHaveBeenCalledTimes(1);
    });

    /** A USD fill on a EUR account: 10 shares at 110 dollars cost 1000 euros, so 1.1 dollars per euro. */
    const usdFill = (fxRate: number, currency = 'USD', filledAt = new Date().toISOString()) => ({
      fill: {filledAt, price: 110, quantity: 10, walletImpact: {currency: 'EUR', fxRate, netValue: 1000}},
      order: {instrument: {currency}},
    });

    it('takes the rate of the latest fill in USD when no USD position is held', async () => {
      mockMethods.getEquityPositions.mockResolvedValue([]);
      mockMethods.getHistoryOrdersPage.mockResolvedValue({
        items: [usdFill(1, 'EUR'), usdFill(1.1), {...usdFill(1.3), fill: {...usdFill(1.3).fill, price: 130}}],
        nextPagePath: null,
      });

      const {counter} = await broker.getAvailableBalances(msft);

      expect(counter.times(1.0015).toFixed(2), 'the newest USD fill comes first').toBe('1100.00');
    });

    it('reads a fill rate quoted the other way round, as euros per dollar', async () => {
      mockMethods.getEquityPositions.mockResolvedValue([]);
      mockMethods.getHistoryOrdersPage.mockResolvedValue({items: [usdFill(1 / 1.1)], nextPagePath: null});

      const {counter} = await broker.getAvailableBalances(msft);

      expect(counter.times(1.0015).toFixed(2), 'still 1.1 dollars per euro').toBe('1100.00');
    });

    it('looks further back in the history for a fill in USD', async () => {
      mockMethods.getEquityPositions.mockResolvedValue([]);
      mockMethods.getHistoryOrdersPage
        .mockResolvedValueOnce({items: [usdFill(1, 'EUR')], nextPagePath: '/page2'})
        .mockResolvedValueOnce({items: [usdFill(1.1)], nextPagePath: null});

      const {counter} = await broker.getAvailableBalances(msft);

      expect(counter.times(1.0015).toFixed(2)).toBe('1100.00');
      expect(mockMethods.getHistoryOrdersPage).toHaveBeenLastCalledWith({nextPath: '/page2'});
    });

    it('reports no dollars but still the shares when nothing tells the rate, so a sell is never held up', async () => {
      mockMethods.getEquityPositions.mockResolvedValue([]);
      mockMethods.getHistoryOrdersPage.mockResolvedValue({items: [], nextPagePath: null});
      mockMethods.getPositions.mockResolvedValue([{...msftHeld, quantity: 2}]);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const {base, counter} = await broker.getAvailableBalances(msft);

      expect([base.toFixed(), counter.toFixed()]).toEqual(['2', '0']);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/no rate to convert/));

      mockMethods.getEquityPositions.mockResolvedValue([nvidia]);
      const soon = await broker.getAvailableBalances(msft);
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      const later = await broker.getAvailableBalances(msft);
      expect(soon.counter.toFixed(), 'a miss is kept for a minute, sparing the history quota').toBe('0');
      expect(later.counter.gt(0), 'and asked again after it').toBe(true);
    });

    it('skips a fill more than a week old, whose rate may be far off', async () => {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60_000 - 1).toISOString();
      mockMethods.getEquityPositions.mockResolvedValue([]);
      mockMethods.getHistoryOrdersPage.mockResolvedValue({
        items: [usdFill(1.3, 'USD', weekAgo), usdFill(1.1)],
        nextPagePath: null,
      });

      const {counter} = await broker.getAvailableBalances(msft);

      expect(counter.times(1.0015).toFixed(2)).toBe('1100.00');
    });

    it('reports the shares without waiting on a rate lookup that hangs', async () => {
      vi.useFakeTimers();
      mockMethods.getEquityPositions.mockReturnValue(new Promise(() => {}));
      mockMethods.getPositions.mockResolvedValue([msftHeld]);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const read = broker.getAvailableBalances(msft);
      await vi.advanceTimersByTimeAsync(10_000);
      const {base, counter} = await read;
      vi.useRealTimers();

      expect([base.toFixed(), counter.toFixed()], 'a sell of its 3 shares goes ahead').toEqual(['3', '0']);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/too long/));

      mockMethods.getEquityPositions.mockResolvedValue([nvidia]);
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
      const next = await broker.getAvailableBalances(msft);
      expect(next.counter.gt(0), 'the hung lookup is given up, not waited on by every later read').toBe(true);
    });

    it('asks for the rate once for reads at the same time', async () => {
      mockMethods.getEquityPositions.mockResolvedValue([nvidia]);

      await Promise.all([broker.getAvailableBalances(msft), broker.getAvailableBalances(msft)]);
      await broker.getAvailableBalances(msft);

      expect(mockMethods.getEquityPositions).toHaveBeenCalledTimes(1);
    });

    it('asks for no rate when there is no cash to convert', async () => {
      mockMethods.getAccountCash.mockResolvedValue({
        blocked: 0,
        free: 0,
        invested: 0,
        pieCash: 0,
        ppl: 0,
        result: 0,
        total: 0,
      });

      const {counter} = await broker.getAvailableBalances(msft);

      expect(counter.toFixed()).toBe('0');
      expect(mockMethods.getEquityPositions).not.toHaveBeenCalled();
    });

    it('takes EUR cash as it is for a EUR instrument, without asking for a rate', async () => {
      const {counter} = await broker.getAvailableBalances(sap);

      expect(counter.toFixed()).toBe('1000');
      expect(mockMethods.getEquityPositions).not.toHaveBeenCalled();
    });
  });

  describe('getFeeRates', () => {
    it('charges the conversion fee only when the instrument is in another currency', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});

      const foreign = await broker.getFeeRates(new TradingPair('AAPL', 'USD'));
      const domestic = await broker.getFeeRates(new TradingPair('ALV', 'EUR'));

      expect(
        foreign.CURRENCY_CONVERSION_FEE?.toString(),
        'Trading212 bakes 0.15% into the rate when an order has to convert, as its ledger shows'
      ).toBe('0.0015');
      expect(domestic.CURRENCY_CONVERSION_FEE, 'no conversion, no conversion fee').toBeUndefined();
    });

    it('compares against the primary currency even though wallets exist in others', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});

      const rates = await broker.getFeeRates(new TradingPair('AAPL', 'USD'));

      expect(
        rates.CURRENCY_CONVERSION_FEE?.toString(),
        'neither order endpoint takes a currency, so an API order settles from the primary currency and converts however the account is funded'
      ).toBe('0.0015');
    });
  });

  describe('getFeeAsset', () => {
    it('reports a trade’s fees in the settling wallet, not the instrument currency', async () => {
      mockMethods.getAccountInfo.mockResolvedValue({currencyCode: 'EUR', id: 1});
      const pair = new TradingPair('AAPL', 'USD');

      const estimate = await broker.estimateFee(pair, OrderType.MARKET, new Big(1_000));

      expect(
        estimate.feeAsset,
        'every live US-stock fill on this EUR account booked its CURRENCY_CONVERSION_FEE in EUR; a manual wallet conversion charges in the acquired currency, which is a different operation'
      ).toBe('EUR');
    });
  });

  describe('getOpenOrders', () => {
    const FORD = new TradingPair('F_US_EQ', 'USD');

    it('reports a resting stop, so a protected position cannot read as a bare one', async () => {
      mockMethods.getOrders.mockResolvedValue([
        {
          id: 61059380207,
          quantity: -101,
          status: Trading212OrderStatus.NEW,
          stopPrice: 11.23,
          strategy: 'QUANTITY',
          ticker: 'F_US_EQ',
          type: 'STOP',
        },
      ]);

      const [order] = await broker.getOpenOrders(FORD);

      expect(order, 'a stop placed in the app or by the CLI is still an open order').toMatchObject({
        id: '61059380207',
        side: OrderSide.SELL,
        size: '101',
        stopPrice: '11.23',
        type: OrderType.STOP,
      });
    });

    it('leaves out a notional order, whose size is money rather than shares', async () => {
      mockMethods.getOrders.mockResolvedValue([
        {
          id: 61003102430,
          status: Trading212OrderStatus.NEW,
          strategy: 'VALUE',
          ticker: 'F_US_EQ',
          type: 'MARKET',
          value: 1_000,
        },
      ]);

      const orders = await broker.getOpenOrders(FORD);

      expect(orders, 'a €1,000 order has no share count to put in the neutral size').toHaveLength(0);
    });
  });
});
