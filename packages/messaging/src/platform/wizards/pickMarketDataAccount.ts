import {AlpacaBroker} from '@typedtrader/exchange';
import {Account} from '../../database/models/Account.js';
import {inlineKeyboard, type InlineButton, type WizardConversation} from './shared.js';

type ModeCallback = Awaited<ReturnType<WizardConversation['waitForCallbackQuery']>>;

/** Asks whose credentials feed the candles, or says why nobody's can and returns nothing. */
export async function pickMarketDataAccount(
  conversation: WizardConversation,
  modeCb: ModeCallback,
  {exchange, header, isPaper, userId}: {exchange: string; header: string; isPaper: boolean; userId: string}
) {
  /*
   * The data source must run in the same mode: Alpaca serves data from different
   * environments (data.sandbox vs data.alpaca) and keys for paper vs live, so a paper
   * account can only feed a paper account and likewise for live.
   */
  const modeLabel = isPaper ? 'Paper' : 'Live';
  const dataSourceAccounts = await conversation.external(() =>
    Account.findByUserId(userId).filter(
      candidate => candidate.exchange === AlpacaBroker.NAME && candidate.isPaper === isPaper
    )
  );

  if (dataSourceAccounts.length === 0) {
    await modeCb.editMessageText(
      `${exchange} has no market data of its own and needs an existing ${modeLabel} ${AlpacaBroker.NAME} account as its data source.\n\nAdd a ${modeLabel} ${AlpacaBroker.NAME} account first, then re-run /accountAdd.`
    );
    return undefined;
  }

  const dataSourceButtons: InlineButton[][] = dataSourceAccounts.map(candidate => [
    {
      callback_data: `accountadd:mds:${candidate.id}`,
      text: `${candidate.name} (${candidate.isPaper ? 'Paper' : 'Live'})`,
    },
  ]);
  await modeCb.editMessageText(
    `${header}\n\nPick the account to use for market data:`,
    inlineKeyboard(dataSourceButtons)
  );

  const dataSourceCb = await conversation.waitForCallbackQuery(
    dataSourceAccounts.map(candidate => `accountadd:mds:${candidate.id}`)
  );
  await dataSourceCb.answerCallbackQuery();
  const pickedSource = typeof dataSourceCb.match === 'string' ? dataSourceCb.match.split(':')[2] : undefined;
  const accountId = pickedSource === undefined ? (dataSourceAccounts[0]?.id ?? null) : Number(pickedSource);

  return {accountId, dataSourceCb};
}
