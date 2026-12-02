import {Account} from '../../database/models/Account.js';
import {MomentumPortfolio} from '../../database/models/MomentumPortfolio.js';
import {logger} from '../../logger.js';
import {inlineKeyboard, type InlineButton, type WizardContext, type WizardConversation} from './shared.js';

export interface MomentumAddWizardArgs {
  userId: string;
}

/** Holdings the portfolio carries. The measured edge sits near the head of the ranking and fades by about rank thirty. */
const SIZES = [10, 20, 30] as const;

/** Average ranges below the entry for each holding's floor. Two and three performed alike; the gap was noise. */
const MULTIPLES = ['2', '3'] as const;

/**
 * Creates a momentum portfolio for the scheduler to keep aligned with the S&P 500 ranking.
 *
 * It is created switched off. The thing this guards against is a portfolio that starts trading an
 * account the moment it is typed, before anybody has looked at what it intends to buy, so enabling
 * it is a second, deliberate step.
 */
export function makeMomentumAddWizard() {
  return async function momentumAddWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: MomentumAddWizardArgs
  ): Promise<void> {
    const accounts = await conversation.external(() =>
      Account.findByUserId(args.userId).map(account => ({
        exchange: account.exchange,
        id: account.id,
        isPaper: account.isPaper,
        name: account.name,
      }))
    );

    /* Alpaca alone: the ranking needs its bars, and no other broker here serves them. */
    const usable = accounts.filter(account => account.exchange.toLowerCase().includes('alpaca'));
    if (usable.length === 0) {
      await ctx.reply(
        accounts.length === 0
          ? 'No account found. Use /accountAdd first.'
          : 'No Alpaca account found. The momentum ranking reads Alpaca bars, so it needs one.'
      );
      return;
    }

    const existing = await conversation.external(() => MomentumPortfolio.findByUserId(args.userId));
    const taken = new Set(existing.map(row => row.accountId));
    const free = usable.filter(account => !taken.has(account.id));
    if (free.length === 0) {
      await ctx.reply(
        'Every Alpaca account already has a momentum portfolio. Use /momentumList to see them, since two on one account would fight over the same holdings.'
      );
      return;
    }

    await ctx.reply(
      'Pick an account:',
      inlineKeyboard(
        free.map(account => [
          {
            callback_data: `momentumadd:acc:${account.id}`,
            text: `${account.name} (${account.exchange}${account.isPaper ? ' paper' : ''})`,
          },
        ]) satisfies InlineButton[][]
      )
    );

    const accountCb = await conversation.waitForCallbackQuery(free.map(account => `momentumadd:acc:${account.id}`));
    await accountCb.answerCallbackQuery();
    const accountId = Number.parseInt(
      typeof accountCb.match === 'string' ? (accountCb.match.split(':')[2] ?? '') : '',
      10
    );
    const account = free.find(entry => entry.id === accountId);
    if (!account) {
      await ctx.reply('That account is no longer available. Aborted.');
      return;
    }

    await accountCb.editMessageText(
      'How many holdings?\n\nThe measured edge sits near the top of the ranking and has faded by about rank thirty, so a wider portfolio tracks the index more closely.',
      inlineKeyboard([SIZES.map(size => ({callback_data: `momentumadd:top:${size}`, text: `Top ${size}`}))])
    );
    const topCb = await conversation.waitForCallbackQuery(SIZES.map(size => `momentumadd:top:${size}`));
    await topCb.answerCallbackQuery();
    const topN = Number.parseInt(typeof topCb.match === 'string' ? (topCb.match.split(':')[2] ?? '') : '', 10);

    await topCb.editMessageText(
      `Top ${topN}.\n\nHow far below each entry should its protective floor sit? The floor never moves once set — a trailing stop ratchets up and eventually sells every position it protects.`,
      inlineKeyboard([
        MULTIPLES.map(multiple => ({callback_data: `momentumadd:atr:${multiple}`, text: `${multiple}x ATR`})),
      ])
    );
    const atrCb = await conversation.waitForCallbackQuery(MULTIPLES.map(multiple => `momentumadd:atr:${multiple}`));
    await atrCb.answerCallbackQuery();
    const atrMultiple = typeof atrCb.match === 'string' ? (atrCb.match.split(':')[2] ?? '2') : '2';

    const result = await conversation.external(() => {
      try {
        return {
          ok: true as const,
          row: MomentumPortfolio.create({accountId, atrMultiple, enabled: false, topN, userId: args.userId}),
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        logger.error({message}, 'momentumAdd wizard failed');
        return {error: message, ok: false as const};
      }
    });

    if (!result.ok) {
      await ctx.reply(`Error creating momentum portfolio: ${result.error}`);
      return;
    }

    await atrCb.editMessageText(
      [
        `Momentum portfolio created (ID: ${result.row.id})`,
        '',
        `Account: ${account.name}${account.isPaper ? ' (paper)' : ''}`,
        `Holdings: top ${topN} by 12-1 momentum, equal weighted, rebalanced monthly`,
        `Floor: ${atrMultiple}x ATR below each entry, re-armed at each rebalance`,
        `Order cap: ${result.row.maxOrders} per rebalance`,
        '',
        '**It is switched off.** Run /momentumEnable ' +
          `${result.row.id} when you want it to trade — the first rebalance will sell everything the account holds that is not in the ranking.`,
        '',
        account.isPaper
          ? 'This is a paper account, so the first month costs nothing to watch.'
          : '**This is a live account.** Consider running it on paper for a month first.',
      ].join('\n')
    );
  };
}
