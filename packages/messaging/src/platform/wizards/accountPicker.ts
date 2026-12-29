import {Account, type AccountAttributes} from '../../database/models/Account.js';
import {inlineKeyboard} from './shared.js';

type AccountChoice = Pick<AccountAttributes, 'exchange' | 'id' | 'isPaper' | 'name'>;

/** Only what the buttons show, because a wizard stores what it loads and must not store API keys. */
export function accountChoices(userId: string): AccountChoice[] {
  return Account.findByUserId(userId).map(({exchange, id, isPaper, name}) => ({exchange, id, isPaper, name}));
}

export function accountKeyboard(accounts: readonly AccountChoice[], callbackPrefix: string) {
  return inlineKeyboard(
    accounts.map(({exchange, id, isPaper, name}) => [
      {callback_data: `${callbackPrefix}${id}`, text: `${name} (${exchange}${isPaper ? ' paper' : ''})`},
    ])
  );
}

/** The value of a `wizard:step:value` button. */
export function pickedValue(match: string | RegExpMatchArray | undefined): string {
  return typeof match === 'string' ? (match.split(':')[2] ?? '') : '';
}
