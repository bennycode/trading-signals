import {describe, expect, it, vi} from 'vitest';
import {OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import {EmailNotifier} from './EmailNotifier.js';
import type {TradeEvent} from './Notifier.js';

const event = (userId: string): TradeEvent => ({
  accountId: 3,
  accountName: 'live',
  fill: {
    created_at: '2026-12-07T15:00:00Z',
    fee: '0',
    feeAsset: 'USD',
    order_id: '7',
    orderType: OrderType.STOP,
    pair: new TradingPair('NET', 'USD'),
    position: OrderPosition.LONG,
    price: '338.1',
    side: OrderSide.SELL,
    size: '2',
  },
  kind: 'stopFilled',
  news: {kind: 'unavailable'},
  userId,
});

describe('EmailNotifier', () => {
  it('mails a stop fill of its owner to the sending address, naming the account and symbol in the subject', async () => {
    const sendMail = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
    await new EmailNotifier({sendMail}, 'owner@example.com', 'telegram:1').notify(event('telegram:1'));
    expect(sendMail).toHaveBeenCalledWith({
      from: 'owner@example.com',
      subject: 'Stop filled on live: NET',
      text: '🛑 Stop filled on live: NET, 2 sh at 338.10 USD.\n\nNews lookup unavailable.',
      to: 'owner@example.com',
    });
  });

  it('leaves the accounts of other owners alone', async () => {
    const sendMail = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
    await new EmailNotifier({sendMail}, 'owner@example.com', 'telegram:1').notify(event('telegram:2'));
    expect(sendMail, 'another owner on the same bot must not see these trades').not.toHaveBeenCalled();
  });

  it('includes the attached stock news in the email body', async () => {
    const sendMail = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
    await new EmailNotifier({sendMail}, 'owner@example.com', 'telegram:1').notify({
      ...event('telegram:1'),
      news: {kind: 'empty', lookbackDays: 3},
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'owner@example.com',
      subject: 'Stop filled on live: NET',
      text: '🛑 Stop filled on live: NET, 2 sh at 338.10 USD.\n\nNo news found in the last 3 days.',
      to: 'owner@example.com',
    });
  });
});
