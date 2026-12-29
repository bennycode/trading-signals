import {TradingPair} from '@typedtrader/exchange';
import {parseThreshold} from '../../validation/parseThreshold.js';
import {logger} from '../../logger.js';
import type {WatchMonitor} from '../../service/index.js';
import {accountChoices, accountKeyboard, pickedValue} from './accountPicker.js';
import {createWatch} from './createWatch.js';
import {inlineKeyboard, waitForTextOrCancel, type WizardContext, type WizardConversation} from './shared.js';

export interface WatchAddWizardArgs {
  userId: string;
}

const INTERVALS = ['1m', '5m', '15m', '1h', '6h', '12h', '1d'] as const;

export function makeWatchAddWizard(deps: {watchMonitor: () => WatchMonitor | undefined}) {
  return async function watchAddWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: WatchAddWizardArgs
  ): Promise<void> {
    const accounts = await conversation.external(() => accountChoices(args.userId));
    if (accounts.length === 0) {
      await ctx.reply('No account found. Use /accountAdd first.');
      return;
    }

    await ctx.reply('Pick an account:', accountKeyboard(accounts, 'watchadd:acc:'));

    const accountCb = await conversation.waitForCallbackQuery(accounts.map(a => `watchadd:acc:${a.id}`));
    await accountCb.answerCallbackQuery();
    const accountId = Number.parseInt(pickedValue(accountCb.match), 10);

    await accountCb.editMessageText('Send a trading pair (e.g. SHOP,USD):');
    const pairResp = await waitForTextOrCancel(conversation, ctx);
    if (pairResp.cancelled) {
      return;
    }
    const pairStr = pairResp.text;
    let pair: TradingPair;
    try {
      pair = TradingPair.fromString(pairStr, ',');
    } catch {
      await ctx.reply(`Invalid pair "${pairStr}". Use BASE,COUNTER format. Aborted.`);
      return;
    }

    await ctx.reply(
      `Pair: ${pairStr}\nSelect check interval:`,
      inlineKeyboard([
        INTERVALS.slice(0, 4).map(i => ({callback_data: `watchadd:int:${i}`, text: i})),
        INTERVALS.slice(4).map(i => ({callback_data: `watchadd:int:${i}`, text: i})),
      ])
    );
    const intervalCb = await conversation.waitForCallbackQuery(INTERVALS.map(i => `watchadd:int:${i}`));
    await intervalCb.answerCallbackQuery();
    const interval = typeof intervalCb.match === 'string' ? intervalCb.match.split(':')[2] : INTERVALS[0];

    await intervalCb.editMessageText(
      `Pair: ${pairStr}\nInterval: ${interval}\nAlert direction:`,
      inlineKeyboard([
        [
          {callback_data: 'watchadd:dir:up', text: '⬆️ Up'},
          {callback_data: 'watchadd:dir:down', text: '⬇️ Down'},
        ],
      ])
    );
    const directionCb = await conversation.waitForCallbackQuery(['watchadd:dir:up', 'watchadd:dir:down']);
    await directionCb.answerCallbackQuery();
    const direction: 'up' | 'down' = directionCb.match === 'watchadd:dir:up' ? 'up' : 'down';

    await directionCb.editMessageText(
      `Pair: ${pairStr}\nInterval: ${interval}\nDirection: ${direction}\nThreshold type:`,
      inlineKeyboard([
        [
          {callback_data: 'watchadd:type:percent', text: '% Percent'},
          {callback_data: 'watchadd:type:absolute', text: '# Absolute'},
        ],
      ])
    );
    const typeCb = await conversation.waitForCallbackQuery(['watchadd:type:percent', 'watchadd:type:absolute']);
    await typeCb.answerCallbackQuery();
    const thresholdType: 'percent' | 'absolute' = typeCb.match === 'watchadd:type:percent' ? 'percent' : 'absolute';

    await typeCb.editMessageText(
      `Pair: ${pairStr}\nInterval: ${interval}\nDirection: ${direction}\nType: ${thresholdType}\n\nSend the threshold value (e.g. 5 for 5%):`
    );
    const valueResp = await waitForTextOrCancel(conversation, ctx);
    if (valueResp.cancelled) {
      return;
    }
    const valueStr = valueResp.text;
    const thresholdInput = `${direction === 'up' ? '+' : '-'}${valueStr}${thresholdType === 'percent' ? '%' : ''}`;
    const threshold = parseThreshold(thresholdInput);
    if (!threshold) {
      await ctx.reply(`Invalid threshold value "${valueStr}". Aborted.`);
      return;
    }

    await ctx.reply('Creating watch…');

    const result = await conversation.external(() =>
      createWatch({accountId, direction, interval: interval ?? '', pair, pairStr, threshold, userId: args.userId})
    );

    if (!result.ok) {
      await ctx.reply(`Error creating watch: ${result.error}`);
      return;
    }

    const displayThreshold =
      threshold.type === 'percent'
        ? `${direction === 'up' ? '+' : '-'}${threshold.value}%`
        : `${direction === 'up' ? '+' : '-'}${threshold.value} ${result.counter}`;
    await ctx.reply(
      `Watch created (ID: ${result.watch.id})\nPair: ${pairStr}\nBaseline: ${result.baselinePrice} ${result.counter}\nAlert when: ${displayThreshold} (${result.alertPrice} ${result.counter})\nCheck every: ${interval}`
    );

    const watchMonitor = deps.watchMonitor();
    if (watchMonitor) {
      try {
        await conversation.external(() => watchMonitor.subscribeToWatch(result.watch));
      } catch (error) {
        logger.error({err: error}, 'Error subscribing to new watch');
      }
    }
  };
}
