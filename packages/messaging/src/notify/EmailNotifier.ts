import {describeTradeEvent} from './describeTradeEvent.js';
import type {Notifier, TradeEvent} from './Notifier.js';

type Mailer = {
  sendMail(mail: {from: string; subject: string; text: string; to: string}): Promise<unknown>;
};

/**
 * Mails one owner, from their own address to itself. A bot can serve several owners, so the accounts of
 * anyone else are left to their chat.
 */
export class EmailNotifier implements Notifier {
  readonly #mailer: Mailer;
  readonly #address: string;
  readonly #userId: string;

  constructor(mailer: Mailer, address: string, userId: string) {
    this.#mailer = mailer;
    this.#address = address;
    this.#userId = userId;
  }

  async notify(event: TradeEvent): Promise<void> {
    if (event.userId !== this.#userId) {
      return;
    }
    await this.#mailer.sendMail({
      from: this.#address,
      subject: `Stop filled on ${event.accountName}: ${event.fill.pair.base}`,
      text: describeTradeEvent(event),
      to: this.#address,
    });
  }
}
