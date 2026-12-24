import type {Context} from 'grammy';
import type {Conversation, ConversationFlavor} from '@grammyjs/conversations';
import {logger} from '../../logger.js';

export interface SecretMessage {
  chatId: number;
  messageId: number;
  label: string;
}

export type WizardContext = ConversationFlavor<Context>;
export type WizardConversation = Conversation<WizardContext, WizardContext>;

export interface InlineButton {
  text: string;
  callback_data: string;
}

export function inlineKeyboard(rows: InlineButton[][]) {
  return {reply_markup: {inline_keyboard: rows}};
}

export const ACCOUNT_ADD_WIZARD_ID = 'accountAdd';
export const ACCOUNT_EDIT_WIZARD_ID = 'accountEdit';
export const MARKET_DATA_ADD_WIZARD_ID = 'marketDataAdd';
export const WATCH_ADD_WIZARD_ID = 'watchAdd';
export const STRATEGY_ADD_WIZARD_ID = 'strategyAdd';

/**
 * Waits for a text message. If the user sends a `/command` instead of the
 * expected text input, the wizard is cancelled cleanly and `cancelled: true`
 * is returned so the caller can `return` immediately. Alpaca API keys / pairs
 * / JSON configs never legitimately start with `/`, so this heuristic is safe
 * in practice.
 */
export async function waitForTextOrCancel(
  conversation: WizardConversation,
  ctx: WizardContext
): Promise<{text: string; cancelled: boolean}> {
  const msgCtx = await conversation.waitFor('message:text');
  const text = msgCtx.msg.text.trim();
  if (text.startsWith('/')) {
    const isExplicitCancel = text.toLowerCase().startsWith('/cancel');
    await ctx.reply(isExplicitCancel ? 'Cancelled.' : 'Wizard cancelled. Resend your command to start fresh.');
    return {cancelled: true, text: ''};
  }
  return {cancelled: false, text};
}

/**
 * Delete secret-bearing messages from the chat. Uses primitive ids + ctx.api so the
 * external callback doesn't depend on the waitFor context objects, which have
 * replay-time quirks when used with conversation.external.
 */
export async function deleteSecretMessages(
  conversation: WizardConversation,
  ctx: WizardContext,
  source: string,
  messages: SecretMessage[]
): Promise<void> {
  await conversation.external(async () => {
    for (const {chatId, label, messageId} of messages) {
      try {
        await ctx.api.deleteMessage(chatId, messageId);
      } catch (error) {
        logger.warn({err: error, label}, `${source}: failed to delete secret message`);
      }
    }
  });
}
