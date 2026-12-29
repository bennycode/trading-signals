import {AlpacaBroker, IbkrBroker, Trading212Broker} from '@typedtrader/exchange';
import {logger} from '../../logger.js';
import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {credentialLabels} from './credentialLabels.js';
import {pickMarketDataAccount} from './pickMarketDataAccount.js';
import {
  deleteSecretMessages,
  inlineKeyboard,
  waitForTextOrCancel,
  type InlineButton,
  type WizardContext,
  type WizardConversation,
} from './shared.js';

/**
 * Brokers that bring no market-data feed of their own and therefore must reuse another
 * account's credentials for candles. Currently only Trading212.
 */
const EXCHANGES_WITHOUT_MARKET_DATA: readonly string[] = [Trading212Broker.NAME];

export interface AccountAddWizardArgs {
  userId: string;
}

const EXCHANGES = [AlpacaBroker.NAME, Trading212Broker.NAME, IbkrBroker.NAME] as const;

export function makeAccountAddWizard(getLifecycle: () => Pick<AccountLifecycle, 'add'> | undefined) {
  return async function accountAddWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: AccountAddWizardArgs
  ): Promise<void> {
    const exchangeButtons: InlineButton[][] = EXCHANGES.map(name => [
      {callback_data: `accountadd:ex:${name}`, text: name},
    ]);
    await ctx.reply('Pick an exchange:', inlineKeyboard(exchangeButtons));

    const exchangeCb = await conversation.waitForCallbackQuery(EXCHANGES.map(n => `accountadd:ex:${n}`));
    await exchangeCb.answerCallbackQuery();
    // The buttons only offer the brokers this bot knows, so the pick is one of them.
    const [defaultExchange = 'alpaca'] = EXCHANGES;
    const picked = typeof exchangeCb.match === 'string' ? exchangeCb.match.split(':')[2] : undefined;
    const exchange = picked ?? defaultExchange;

    await exchangeCb.editMessageText(
      `Broker: ${exchange}\nChoose account mode:`,
      inlineKeyboard([
        [
          {callback_data: 'accountadd:mode:paper', text: '📝 Paper'},
          {callback_data: 'accountadd:mode:live', text: '💵 Live'},
        ],
      ])
    );

    const modeCb = await conversation.waitForCallbackQuery(['accountadd:mode:paper', 'accountadd:mode:live']);
    await modeCb.answerCallbackQuery();
    const isPaper = modeCb.match === 'accountadd:mode:paper';

    const header = `Broker: ${exchange}\nMode: ${isPaper ? 'Paper' : 'Live'}`;

    /*
     * Brokers without their own market-data feed (e.g. Trading212) reuse another account's
     * credentials for candles. Ask which existing account should serve as that data source.
     */
    let marketDataAccountId: number | null = null;
    if (EXCHANGES_WITHOUT_MARKET_DATA.includes(exchange)) {
      const picked = await pickMarketDataAccount(conversation, modeCb, {
        exchange,
        header,
        isPaper,
        userId: args.userId,
      });
      if (!picked) {
        return;
      }
      marketDataAccountId = picked.accountId;

      await picked.dataSourceCb.editMessageText(`${header}\n\nSend a name for this account:`);
    } else {
      await modeCb.editMessageText(`${header}\n\nSend a name for this account:`);
    }

    const nameResp = await waitForTextOrCancel(conversation, ctx);
    if (nameResp.cancelled) {
      return;
    }
    const name = nameResp.text;
    if (!name) {
      await ctx.reply('Account name cannot be empty. Aborted.');
      return;
    }

    const labels = credentialLabels(exchange, isPaper);

    await ctx.reply(`Send the ${labels.key} (the message will be deleted after receipt):`);
    const apiKeyCtx = await conversation.waitFor('message:text');
    const apiKey = apiKeyCtx.msg.text.trim();
    const apiKeyChatId = apiKeyCtx.msg.chat.id;
    const apiKeyMessageId = apiKeyCtx.msg.message_id;
    if (apiKey.startsWith('/')) {
      await ctx.api.deleteMessage(apiKeyChatId, apiKeyMessageId).catch(() => {});
      await ctx.reply('Wizard cancelled. Resend your command to start fresh.');
      return;
    }

    await ctx.reply(`Send the ${labels.secret} (the message will be deleted after receipt):`);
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

    await deleteSecretMessages(conversation, ctx, 'accountAdd', [
      {chatId: apiKeyChatId, label: labels.key, messageId: apiKeyMessageId},
      {chatId: apiSecretChatId, label: labels.secret, messageId: apiSecretMessageId},
    ]);

    /*
     * Verifying IBKR is not a request but a gateway launch: it downloads the Client Portal
     * Gateway on first use, drives its login form, and then waits on a second factor. Saying so
     * first, because otherwise the wizard looks hung for the minutes that takes.
     */
    if (exchange === IbkrBroker.NAME) {
      await ctx.reply(
        `Starting the IBKR Client Portal Gateway and logging in as this ${isPaper ? 'paper' : 'live'} user. The gateway is downloaded on first use, and IBKR then asks for your second factor — approve it on your phone. This can take a few minutes.`
      );
    }

    await ctx.reply('Validating credentials…');

    const result = await conversation.external(async () => {
      try {
        const lifecycle = getLifecycle();
        if (!lifecycle) {
          throw new Error('Account management is unavailable.');
        }
        const id = await lifecycle.add({
          apiKey,
          apiSecret,
          exchange,
          isPaper,
          marketDataAccountId,
          name,
          userId: args.userId,
        });
        return {id, ok: true as const};
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        logger.error({err: error}, 'accountAdd wizard failed');
        return {error: message, ok: false as const};
      }
    });

    if (result.ok) {
      await ctx.reply(`Account created (ID: ${result.id}). Connection test passed.`);
    } else {
      await ctx.reply(`Error creating account: ${result.error}`);
    }
  };
}
