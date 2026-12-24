import {describe, expect, it, vi} from 'vitest';
import type {logger} from '../../logger.js';
import {makeMarketDataAddWizard} from './marketDataAddWizard.js';
import type {WizardContext, WizardConversation} from './shared.js';

vi.mock(import('../../broker/extraMarketData.js'), () => ({PROVIDER_NAMES: ['EODHD'] as const}));
vi.mock(import('../../logger.js'), () => ({
  logger: {error: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

/** Answers the dialog with a click on the first button and then with `text`. */
async function run(text: string, addMarketData: (...args: unknown[]) => Promise<number>) {
  const replies: string[] = [];
  const deleted: number[] = [];
  const reply = async (message: string) => void replies.push(message);
  const ctx = {
    api: {deleteMessage: async (_chatId: number, messageId: number) => void deleted.push(messageId)},
    reply,
  } as unknown as WizardContext;
  const conversation = {
    external: async (task: () => unknown) => task(),
    waitFor: async () => ({msg: {chat: {id: 1}, message_id: 7, text}}),
    waitForCallbackQuery: async ([match]: string[]) => ({
      answerCallbackQuery: async () => {},
      editMessageText: reply,
      match,
    }),
  } as unknown as WizardConversation;
  await makeMarketDataAddWizard(() => ({addMarketData}))(conversation, ctx, {userId: 'telegram:42'});
  return {deleted, last: replies.at(-1), replies};
}

describe('marketDataAddWizard', () => {
  it('hands over the key and deletes the message it came in', async () => {
    const add = vi.fn(async () => 3);
    const {deleted, last, replies} = await run(' secret-key ', add);

    expect(add).toHaveBeenCalledWith('telegram:42', 'EODHD', 'secret-key');
    expect(deleted).toEqual([7]);
    expect(last).toContain('saved (ID: 3)');
    expect(replies.join('\n')).not.toContain('secret-key');
  });

  it('says why a key was not saved, and deletes it too', async () => {
    const {deleted, last} = await run('wrong', vi.fn().mockRejectedValue(new Error('401 Unauthorized')));

    expect(last).toContain('401 Unauthorized');
    expect(deleted).toEqual([7]);
  });

  it('stops at a command sent in place of the key', async () => {
    const add = vi.fn(async () => 3);
    const {last} = await run('/accountList', add);

    expect(last).toContain('cancelled');
    expect(add).not.toHaveBeenCalled();
  });
});
