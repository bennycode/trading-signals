import type {Bot} from 'grammy';
import {conversations, createConversation} from '@grammyjs/conversations';
import type {AccountLifecycle} from '../service/index.js';
import {makeAccountAddWizard} from './wizards/accountAddWizard.js';
import {makeAccountEditWizard} from './wizards/accountEditWizard.js';
import {makeMarketDataAddWizard} from './wizards/marketDataAddWizard.js';
import {
  ACCOUNT_ADD_WIZARD_ID,
  ACCOUNT_EDIT_WIZARD_ID,
  MARKET_DATA_ADD_WIZARD_ID,
  STRATEGY_ADD_WIZARD_ID,
  WATCH_ADD_WIZARD_ID,
  type WizardContext,
} from './wizards/shared.js';
import {makeStrategyAddWizard} from './wizards/strategyAddWizard.js';
import {TRADE_WIZARD_ID, tradeWizard} from './wizards/tradeWizard.js';
import {makeWatchAddWizard} from './wizards/watchAddWizard.js';

export function installWizards(bot: Bot<WizardContext>, lifecycle: () => AccountLifecycle | undefined): void {
  /*
   * Install @grammyjs/conversations plugin BEFORE any command handlers are
   * registered. The `conversations()` middleware must run for every update
   * so it can resume active sessions on subsequent callback_query updates,
   * and `createConversation(...)` has to be visible to the command handler
   * that calls `ctx.conversation.enter(...)`.
   */
  bot.use(conversations());
  /*
   * parallel: true lets non-matching updates fall through to downstream
   * middleware (our command handlers). Without it, typing /watchAdd during
   * an active /accountAdd exchange-picker would be dropped, and the global
   * /cancel command could never fire while any wizard was active.
   */
  bot.use(createConversation(tradeWizard, {id: TRADE_WIZARD_ID, parallel: true}));
  bot.use(createConversation(makeAccountAddWizard(lifecycle), {id: ACCOUNT_ADD_WIZARD_ID, parallel: true}));
  bot.use(createConversation(makeAccountEditWizard(lifecycle), {id: ACCOUNT_EDIT_WIZARD_ID, parallel: true}));
  bot.use(createConversation(makeMarketDataAddWizard(lifecycle), {id: MARKET_DATA_ADD_WIZARD_ID, parallel: true}));
  bot.use(
    createConversation(makeWatchAddWizard({watchMonitor: () => lifecycle()?.watchMonitor}), {
      id: WATCH_ADD_WIZARD_ID,
      parallel: true,
    })
  );
  bot.use(
    createConversation(makeStrategyAddWizard({strategyMonitor: () => lifecycle()?.strategyMonitor}), {
      id: STRATEGY_ADD_WIZARD_ID,
      parallel: true,
    })
  );
}
