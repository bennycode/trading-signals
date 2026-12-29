import {TradingPair} from '@typedtrader/exchange';
import {placeOrder} from '../../command/placeOrder.js';
import {Account} from '../../database/models/Account.js';
import {inlineKeyboard, type InlineButton, type WizardContext, type WizardConversation} from './shared.js';
import {type TradeArgs, tradeCommandShape} from './tradeCommand.js';
import {buildTradeActionLabel, buildTradeConfirmation} from './tradeConfirmation.js';

export const TRADE_WIZARD_ID = 'trade';

/*
 * Display (camelCase) names shown in `/help` and usage errors. grammY
 * registration uses the lowercased form so command matching stays
 * case-insensitive via the middleware installed in the constructor.
 */

/**
 * The full trade wizard, expressed as a linear async function. Each `await`
 * detaches and resumes when the user clicks the next button — the plugin
 * handles state and routing for us. No `callback_data` encoding, no manual
 * dispatcher, no step-state machine.
 */
export async function tradeWizard(
  conversation: WizardConversation,
  ctx: WizardContext,
  args: TradeArgs & {userId: string}
): Promise<void> {
  const {userId} = args;

  /*
   * Account lookup touches the database — wrap it in `external` so the
   * conversations engine records the value in the replay log instead of
   * re-executing the query on every resume. Only return the fields needed
   * for the picker so sensitive credentials are not persisted in replay state.
   */
  const accounts = await conversation.external(() =>
    Account.findByUserId(userId).map(acc => ({
      exchange: acc.exchange,
      id: acc.id,
      isPaper: acc.isPaper,
      name: acc.name,
    }))
  );

  if (accounts.length === 0) {
    await ctx.reply('No exchange account found. Use /accountAdd to add one first.');
    return;
  }

  const pair = TradingPair.fromString(args.pairStr, ',');
  const actionLabel = buildTradeActionLabel(args.cmd, pair, args.quantity, args.limitPrice);

  // Step 1: account picker
  const accountButtons: InlineButton[][] = accounts.map(acc => [
    {
      callback_data: `trade:acc:${acc.id}`,
      text: `${acc.name} (${acc.exchange}${acc.isPaper ? ' paper' : ''})`,
    },
  ]);
  await ctx.reply(`${actionLabel}\nSelect an account:`, inlineKeyboard(accountButtons));

  const accountSelection = await conversation.waitForCallbackQuery(accounts.map(acc => `trade:acc:${acc.id}`));
  /*
   * `match` is `string | RegExpMatchArray` in the type system, but since we
   * only pass literal strings as triggers it's always a string at runtime.
   */
  const selectedData = typeof accountSelection.match === 'string' ? accountSelection.match : '';
  const accountId = Number.parseInt(selectedData.split(':')[2] ?? '', 10);

  // Step 2: fetch price context + show confirmation
  const confirmation = await conversation.external(() => buildTradeConfirmation(userId, args, pair, accountId));
  await accountSelection.answerCallbackQuery();
  await accountSelection.editMessageText(confirmation.text, confirmation.keyboard);

  // Step 3: wait for Yes / No
  const decision = await conversation.waitForCallbackQuery(['trade:cnf:y', 'trade:cnf:n']);
  await decision.answerCallbackQuery();
  if (decision.match === 'trade:cnf:n') {
    await decision.editMessageText('Cancelled.');
    return;
  }

  // Step 4: execute
  await decision.editMessageText('Placing order…');
  const result = await conversation.external(() =>
    placeOrder({
      accountId,
      limitPrice: args.limitPrice,
      pair,
      quantity: args.quantity,
      side: tradeCommandShape(args.cmd).side,
      userId,
    })
  );
  await decision.editMessageText(result);
}
