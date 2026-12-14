import {getAuthenticatedBrokerClient} from '@typedtrader/exchange';
import {buildMarketDataFromAccount, getVerifiedBrokerAccountId} from '../../broker/getAccountBrokerClient.js';
import {Account} from '../../database/models/Account.js';
import {logger} from '../../logger.js';
import {restartAccountSessions, type StrategyMonitor, type WatchMonitor} from '../../service/index.js';
import {
  deleteSecretMessages,
  inlineKeyboard,
  type InlineButton,
  type WizardContext,
  type WizardConversation,
} from './shared.js';

export interface AccountEditWizardArgs {
  userId: string;
}

export function makeAccountEditWizard(deps: {
  strategyMonitor: () => StrategyMonitor | undefined;
  watchMonitor: () => WatchMonitor | undefined;
}) {
  return async function accountEditWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: AccountEditWizardArgs
  ): Promise<void> {
    const accounts = await conversation.external(() => Account.findByUserId(args.userId));

    if (accounts.length === 0) {
      await ctx.reply('No account found. Use /accountAdd first.');
      return;
    }

    const accountButtons: InlineButton[][] = accounts.map(account => [
      {
        callback_data: `accountedit:acc:${account.id}`,
        text: `${account.name} (${account.exchange}, ${account.isPaper ? 'Paper' : 'Live'})`,
      },
    ]);
    await ctx.reply('Pick an account to update:', inlineKeyboard(accountButtons));

    const accountCb = await conversation.waitForCallbackQuery(accounts.map(a => `accountedit:acc:${a.id}`));
    await accountCb.answerCallbackQuery();
    const [firstAccount] = accounts;
    if (!firstAccount) {
      await ctx.reply('No account found. Use /accountAdd first.');
      return;
    }
    const pickedId = typeof accountCb.match === 'string' ? accountCb.match.split(':')[2] : undefined;
    const selectedId = pickedId === undefined ? firstAccount.id : Number.parseInt(pickedId, 10);
    const account = accounts.find(a => a.id === selectedId) ?? firstAccount;

    /*
     * The account ID, name, exchange and paper mode are kept — only the
     * credentials change, so all linked watches, strategies and reports stay intact.
     */
    await accountCb.editMessageText(
      `Account: ${account.name}\n\nSend the new API key (the message will be deleted after receipt):`
    );
    const apiKeyCtx = await conversation.waitFor('message:text');
    const apiKey = apiKeyCtx.msg.text.trim();
    const apiKeyChatId = apiKeyCtx.msg.chat.id;
    const apiKeyMessageId = apiKeyCtx.msg.message_id;
    if (apiKey.startsWith('/')) {
      await ctx.api.deleteMessage(apiKeyChatId, apiKeyMessageId).catch(() => {});
      await ctx.reply('Wizard cancelled. Resend your command to start fresh.');
      return;
    }

    await ctx.reply('Send the new API secret (the message will be deleted after receipt):');
    const apiSecretCtx = await conversation.waitFor('message:text');
    const apiSecret = apiSecretCtx.msg.text.trim();
    const apiSecretChatId = apiSecretCtx.msg.chat.id;
    const apiSecretMessageId = apiSecretCtx.msg.message_id;
    if (apiSecret.startsWith('/')) {
      await ctx.api.deleteMessage(apiKeyChatId, apiKeyMessageId).catch(() => {});
      await ctx.api.deleteMessage(apiSecretChatId, apiSecretMessageId).catch(() => {});
      await ctx.reply('Wizard cancelled. Resend your command to start fresh.');
      return;
    }

    await deleteSecretMessages(conversation, ctx, 'accountEdit', [
      {chatId: apiKeyChatId, label: 'API key', messageId: apiKeyMessageId},
      {chatId: apiSecretChatId, label: 'API secret', messageId: apiSecretMessageId},
    ]);

    await ctx.reply('Validating credentials…');

    const result = await conversation.external(async () => {
      try {
        /*
         * Feed-less brokers (e.g. Trading212) need their existing data source resolved to
         * validate; the edit only changes credentials, not marketDataAccountId.
         */
        let marketData;
        if (account.marketDataAccountId !== null) {
          const source = Account.findByUserIdAndId(args.userId, account.marketDataAccountId);
          if (!source) {
            return {
              error: `Market-data account (ID: ${account.marketDataAccountId}) was not found.`,
              ok: false as const,
            };
          }
          marketData = buildMarketDataFromAccount(source);
        }

        const client = await getAuthenticatedBrokerClient(
          {apiKey, apiSecret, exchangeId: account.exchange, isPaper: account.isPaper},
          marketData ? {marketData} : undefined
        );
        const brokerAccountId = await getVerifiedBrokerAccountId(client);
        Account.update(account.id, {apiKey, apiSecret, brokerAccountId});
        return {ok: true as const};
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        logger.error({err: error}, 'accountEdit wizard failed');
        return {error: message, ok: false as const};
      }
    });

    if (result.ok) {
      await ctx.reply(`Account "${account.name}" (ID: ${account.id}) updated successfully. Connection test passed.`);
      await conversation.external(() =>
        restartAccountSessions(account.id, deps.strategyMonitor(), deps.watchMonitor())
      );
    } else {
      await ctx.reply(`Error updating account: ${result.error}`);
    }
  };
}
