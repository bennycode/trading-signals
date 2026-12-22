import {TradingPair} from '@typedtrader/exchange';
import {createStrategy, getAccountStrategyNames, getStrategyNames, isAccountStrategy} from 'trading-strategies';
import {ACCOUNT_WIDE, pairLabel} from '../../command/strategy/pairLabel.js';
import {assertAccountStrategyFits} from '../../command/strategy/strategyAdd.js';
import {Account} from '../../database/models/Account.js';
import {Strategy} from '../../database/models/Strategy.js';
import {logger} from '../../logger.js';
import type {StrategyMonitor} from '../../service/index.js';
import {
  inlineKeyboard,
  waitForTextOrCancel,
  type InlineButton,
  type WizardContext,
  type WizardConversation,
} from './shared.js';

export interface StrategyAddWizardArgs {
  userId: string;
}

export function makeStrategyAddWizard(deps: {strategyMonitor: () => StrategyMonitor | undefined}) {
  return async function strategyAddWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: StrategyAddWizardArgs
  ): Promise<void> {
    const strategies = [...getStrategyNames(), ...getAccountStrategyNames()];
    if (strategies.length === 0) {
      await ctx.reply('No strategies available.');
      return;
    }

    /*
     * Encode the index rather than the strategy name: Telegram caps
     * callback_data at 64 bytes, and names like
     * "@typedtrader/strategy-multi-indicator-confluence" blow past that
     * once prefixed.
     */
    const strategyButtons: InlineButton[][] = strategies.map((name, idx) => [
      {callback_data: `strategyadd:strat:${idx}`, text: name},
    ]);
    await ctx.reply('Pick a strategy:', inlineKeyboard(strategyButtons));

    const stratCb = await conversation.waitForCallbackQuery(strategies.map((_, idx) => `strategyadd:strat:${idx}`));
    await stratCb.answerCallbackQuery();
    const stratIdx = Number.parseInt(typeof stratCb.match === 'string' ? (stratCb.match.split(':')[2] ?? '') : '', 10);
    const strategyName = strategies[stratIdx] ?? '';

    const accounts = await conversation.external(() =>
      Account.findByUserId(args.userId).map(a => ({exchange: a.exchange, id: a.id, isPaper: a.isPaper, name: a.name}))
    );
    if (accounts.length === 0) {
      await stratCb.editMessageText(`Strategy: ${strategyName}\nNo account found. Use /accountAdd first.`);
      return;
    }

    const accountButtons: InlineButton[][] = accounts.map(a => [
      {callback_data: `strategyadd:acc:${a.id}`, text: `${a.name} (${a.exchange}${a.isPaper ? ' paper' : ''})`},
    ]);
    await stratCb.editMessageText(`Strategy: ${strategyName}\nPick an account:`, inlineKeyboard(accountButtons));

    const accountCb = await conversation.waitForCallbackQuery(accounts.map(a => `strategyadd:acc:${a.id}`));
    await accountCb.answerCallbackQuery();
    const accountId = Number.parseInt(
      typeof accountCb.match === 'string' ? (accountCb.match.split(':')[2] ?? '') : '',
      10
    );
    const selectedAccount = accounts.find(a => a.id === accountId);
    const accountLabel = selectedAccount ? selectedAccount.name : `#${accountId}`;

    // A strategy that trades a whole account picks its own instruments.
    const accountWide = isAccountStrategy(strategyName);
    let pairStr = ACCOUNT_WIDE;
    if (accountWide) {
      await accountCb.editMessageText(`Strategy: ${strategyName}\nAccount: ${accountLabel}`);
    } else {
      await accountCb.editMessageText(
        `Strategy: ${strategyName}\nAccount: ${accountLabel}\n\nSend a trading pair (e.g. SHOP,USD):`
      );
      const pairResp = await waitForTextOrCancel(conversation, ctx);
      if (pairResp.cancelled) {
        return;
      }
      pairStr = pairResp.text;
      try {
        TradingPair.fromString(pairStr, ',');
      } catch {
        await ctx.reply(`Invalid pair "${pairStr}". Use BASE,COUNTER format. Aborted.`);
        return;
      }
    }

    await ctx.reply('Send config as JSON (or "{}" for defaults):');
    const cfgResp = await waitForTextOrCancel(conversation, ctx);
    if (cfgResp.cancelled) {
      return;
    }
    const configJson = cfgResp.text || '{}';

    let config: unknown;
    try {
      config = JSON.parse(configJson);
    } catch {
      await ctx.reply(`Invalid JSON "${configJson}". Aborted.`);
      return;
    }

    const result = await conversation.external(async () => {
      try {
        const account = Account.findByPk(accountId);
        if (!account || account.userId !== args.userId) {
          return {error: 'Account not found.', ok: false as const};
        }
        if (accountWide) {
          assertAccountStrategyFits(strategyName, account, config);
        } else {
          createStrategy(strategyName, config);
        }
        const row = Strategy.create({
          accountId,
          config: configJson,
          pair: pairStr,
          strategyName,
        });
        return {accountName: account.name, ok: true as const, strategy: row};
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        logger.error({message}, 'strategyAdd wizard failed');
        return {error: message, ok: false as const};
      }
    });

    if (!result.ok) {
      await ctx.reply(`Error creating strategy: ${result.error}`);
      return;
    }

    await ctx.reply(
      `Strategy created (ID: ${result.strategy.id})\nStrategy: ${strategyName}\nPair: ${pairLabel(result.strategy)}\nAccount: ${result.accountName}`
    );

    const strategyMonitor = deps.strategyMonitor();
    if (strategyMonitor) {
      try {
        await conversation.external(() => strategyMonitor.subscribeToStrategy(result.strategy));
      } catch (error) {
        logger.error({err: error}, 'Error starting strategy');
        await ctx.reply(`Strategy saved but not started: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
}
