import {PROVIDER_NAMES} from '../../broker/extraMarketData.js';
import {logger} from '../../logger.js';
import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {deleteSecretMessages, inlineKeyboard, type WizardContext, type WizardConversation} from './shared.js';

export interface MarketDataAddWizardArgs {
  userId: string;
}

export function makeMarketDataAddWizard(getLifecycle: () => Pick<AccountLifecycle, 'addMarketData'> | undefined) {
  return async function marketDataAddWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: MarketDataAddWizardArgs
  ): Promise<void> {
    const callbackOf = (name: string) => `marketdataadd:${name}`;
    await ctx.reply(
      'Your accounts ask this source for instruments their own market data does not know. Pick a provider:',
      inlineKeyboard(PROVIDER_NAMES.map(name => [{callback_data: callbackOf(name), text: name}]))
    );
    const picked = await conversation.waitForCallbackQuery(PROVIDER_NAMES.map(callbackOf));
    await picked.answerCallbackQuery();
    const provider = PROVIDER_NAMES.find(name => callbackOf(name) === picked.match);
    if (!provider) {
      return;
    }

    await picked.editMessageText(
      `Provider: ${provider}\n\nSend the API key (the message will be deleted after receipt):`
    );
    const {msg} = await conversation.waitFor('message:text');
    const apiKey = msg.text.trim();
    await deleteSecretMessages(conversation, ctx, 'marketDataAdd', [
      {chatId: msg.chat.id, label: 'API key', messageId: msg.message_id},
    ]);
    if (apiKey.startsWith('/')) {
      await ctx.reply('Wizard cancelled. Resend your command to start fresh.');
      return;
    }

    await ctx.reply('Validating the API key…');
    const result = await conversation.external(async () => {
      try {
        const lifecycle = getLifecycle();
        if (!lifecycle) {
          throw new Error('Account management is unavailable.');
        }
        return {id: await lifecycle.addMarketData(args.userId, provider, apiKey), ok: true as const};
      } catch (error) {
        logger.error({err: error}, 'marketDataAdd wizard failed');
        return {error: error instanceof Error ? error.message : 'Unknown error', ok: false as const};
      }
    });
    await ctx.reply(
      result.ok
        ? `Market data source ${provider} saved (ID: ${result.id}). The API key works.`
        : `Error adding market data source: ${result.error}`
    );
  };
}
