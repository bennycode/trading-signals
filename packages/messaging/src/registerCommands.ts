import {
  registerHelpCommand,
  registerStatusCommands,
  registerAboutCommands,
} from './commandRegistration/registerGeneralCommands.js';
import {registerAccountCommands} from './commandRegistration/registerAccountCommands.js';
import {registerWatchCommands} from './commandRegistration/registerWatchCommands.js';
import {registerStrategyCommands} from './commandRegistration/registerStrategyCommands.js';
import {registerReportCommands} from './commandRegistration/registerReportCommands.js';
import type {MessagingPlatform} from './platform/index.js';
import type {AccountLifecycle} from './service/index.js';

/** Registered in the order `/help` lists them. */
export function registerCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
  registerHelpCommand(platform);
  registerAccountCommands(platform, lifecycle);
  registerStatusCommands(platform);
  registerWatchCommands(platform, lifecycle);
  registerStrategyCommands(platform, lifecycle);
  registerReportCommands(platform, lifecycle);
  registerAboutCommands(platform);
}
