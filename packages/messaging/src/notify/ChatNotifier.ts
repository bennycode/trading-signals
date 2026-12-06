import type {PlatformDispatcher} from '../service/PlatformDispatcher.js';
import {describeTradeEvent} from './describeTradeEvent.js';
import type {Notifier, TradeEvent} from './Notifier.js';

/** Tells the account's owner on every chat platform they use, Telegram today. */
export class ChatNotifier implements Notifier {
  readonly #dispatcher: Pick<PlatformDispatcher, 'sendToAccount'>;

  constructor(dispatcher: Pick<PlatformDispatcher, 'sendToAccount'>) {
    this.#dispatcher = dispatcher;
  }

  async notify(event: TradeEvent): Promise<void> {
    await this.#dispatcher.sendToAccount(event.accountId, describeTradeEvent(event));
  }
}
