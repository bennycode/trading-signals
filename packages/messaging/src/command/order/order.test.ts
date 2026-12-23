import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair, type PendingOrder} from '@typedtrader/exchange';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {getAccountBrokerClient} from '../../broker/getAccountBrokerClient.js';
import type {Account, AccountAttributes} from '../../database/models/Account.js';

const {mockAccountModel} = vi.hoisted(() => ({
  mockAccountModel: {
    findByUserId: vi.fn<(userId: string) => AccountAttributes[]>(),
    findByUserIdAndId: vi.fn<(userId: string, id: number) => AccountAttributes | undefined>(),
  },
}));

vi.mock(import('../../broker/getAccountBrokerClient.js'));
vi.mock(import('../../database/models/Account.js'), () => ({
  Account: mockAccountModel as unknown as typeof Account,
}));

const {orderCancel} = await import('./orderCancel.js');
const {orderList} = await import('./orderList.js');

const userId = 'telegram:42';

const account: AccountAttributes = {
  apiKey: 'key',
  apiSecret: 'secret',
  brokerAccountId: null,
  createdAt: null,
  exchange: 'Alpaca',
  id: 1,
  isPaper: true,
  marketDataAccountId: null,
  name: 'Demo',
  updatedAt: null,
  userId,
};

const net = new TradingPair('NET', 'USD');
const stop: PendingOrder = {
  id: '61e69015-8549-4bfd-b9c3-01e75843f47d',
  pair: net,
  side: OrderSide.SELL,
  size: '9.8',
  stopPrice: '190.12',
  type: OrderType.STOP,
};

function setup(orders: PendingOrder[]) {
  const cancelOrderById = vi.fn<(pair: TradingPair, orderId: string) => Promise<void>>(async () => {});
  vi.mocked(getAccountBrokerClient).mockReturnValue(
    Object.assign(new AlpacaBrokerMock({balances: new Map()}), {
      cancelOrderById,
      getCandles: async () => [],
      getRecentCandlesForPairs: async () => new Map(),
      listOpenOrders: async () => orders,
    })
  );
  return cancelOrderById;
}

describe('open orders', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccountModel.findByUserId.mockReturnValue([account]);
    mockAccountModel.findByUserIdAndId.mockImplementation((user, id) =>
      user === userId && id === account.id ? account : undefined
    );
  });

  describe('orderList', () => {
    it('shows every kind of order with the price that matters about it', async () => {
      setup([
        stop,
        {
          id: '61059380207',
          pair: net,
          price: '188',
          side: OrderSide.SELL,
          size: '1',
          stopPrice: '190',
          type: 'STOP_LIMIT',
        },
        {id: '3', pair: net, price: '150', side: OrderSide.BUY, size: '2', type: OrderType.LIMIT},
        {id: '4', pair: net, side: OrderSide.BUY, size: '200', sizeInCounter: true, type: OrderType.MARKET},
        {id: '5', pair: net, side: OrderSide.BUY, size: '7', type: OrderType.MARKET},
      ]);

      expect((await orderList('', userId)).split('\n').map(line => line.trimEnd())).toEqual([
        '**Demo (Paper)**',
        '```',
        'ID           Pair     Order               Size  Price',
        '-----------  -------  ---------------  -------  --------------',
        '61e69015     NET/USD  SELL STOP            9.8  190.12',
        '61059380207  NET/USD  SELL STOP LIMIT        1  190, limit 188',
        '3            NET/USD  BUY LIMIT              2  150',
        '4            NET/USD  BUY MARKET       200 USD  -',
        '5            NET/USD  BUY MARKET             7  -',
        '```',
        'Cancel one with /orderCancel 1 <ID>',
      ]);
    });

    it('says when nothing is open', async () => {
      setup([]);

      expect(await orderList('1', userId)).toBe('**Demo (Paper)**\nNo open orders');
    });

    it("does not list another user's account", async () => {
      setup([stop]);

      expect(await orderList('1', 'telegram:7')).toContain('Error listing orders');
    });
  });

  describe('orderCancel', () => {
    it.each(['61e69015', stop.id])('cancels the order named "%s"', async orderId => {
      const cancel = setup([{...stop, id: 'other'}, stop]);

      expect(await orderCancel(`1  ${orderId}`, userId)).toBe(
        'Asked the broker to cancel SELL STOP of 9.8 NET on "Demo"'
      );
      expect(cancel).toHaveBeenCalledExactlyOnceWith(net, stop.id);
    });

    it('cancels nothing when the short ID fits several orders', async () => {
      const twin = {...stop, id: '61e69015-0000'};
      const cancel = setup([stop, twin]);

      expect(await orderCancel('1 61e69015', userId)).toContain(`${stop.id}, ${twin.id}`);
      expect(cancel).not.toHaveBeenCalled();
    });

    it.each([
      ['1 61e6', 'No open order "61e6" on "Demo"'],
      ['1', 'Name the account and the order'],
      ['1 61e69015 3', 'Name the account and the order'],
      ['2 61e69015', 'Error cancelling order'],
    ])('cancels nothing for "%s"', async (request, answer) => {
      const cancel = setup([stop]);

      expect(await orderCancel(request, userId)).toContain(answer);
      expect(cancel).not.toHaveBeenCalled();
    });

    it("does not cancel an order on another user's account", async () => {
      const cancel = setup([stop]);

      expect(await orderCancel('1 61e69015', 'telegram:7')).toContain('Error cancelling order');
      expect(cancel).not.toHaveBeenCalled();
    });

    it('passes on why the broker refused', async () => {
      setup([stop]).mockRejectedValue(new Error('403 Forbidden'));

      expect(await orderCancel('1 61e69015', userId)).toBe('Error cancelling order: 403 Forbidden');
    });
  });
});
