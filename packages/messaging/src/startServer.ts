import {listenForControl} from './control/controlSocket.js';
import {runControlAction} from './control/runControlAction.js';
import {initializeDatabase} from './database/initializeDatabase.js';
import {logger} from './logger.js';
import nodemailer from 'nodemailer';
import {ChatNotifier} from './notify/ChatNotifier.js';
import {EmailNotifier} from './notify/EmailNotifier.js';
import type {Notifier} from './notify/Notifier.js';
import {StopFillReporter} from './notify/StopFillReporter.js';
import type {MessagingPlatform} from './platform/index.js';
import {TelegramPlatform} from './platform/TelegramPlatform.js';
import {AccountLifecycle, PlatformDispatcher} from './service/index.js';
import {registerCommands} from './registerCommands.js';

export async function startServer() {
  await initializeDatabase();

  const platforms = new Map<string, MessagingPlatform>();

  if (process.env.TELEGRAM_BOT_TOKEN) {
    const telegramPlatform = new TelegramPlatform(process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_OWNER_IDS);
    platforms.set('telegram', telegramPlatform);
  }

  if (platforms.size === 0) {
    logger.warn('No messaging platforms configured. Set TELEGRAM_BOT_TOKEN to enable a platform.');
  }

  const dispatcher = new PlatformDispatcher(platforms);
  const notifiers: Notifier[] = [new ChatNotifier(dispatcher)];
  const {GMAIL_ADDRESS, GMAIL_APP_PASSWORD, GMAIL_OWNER_ID} = process.env;
  if (GMAIL_ADDRESS && GMAIL_APP_PASSWORD && GMAIL_OWNER_ID) {
    const mailer = nodemailer.createTransport({
      auth: {pass: GMAIL_APP_PASSWORD, user: GMAIL_ADDRESS},
      service: 'Gmail',
    });
    notifiers.push(new EmailNotifier(mailer, GMAIL_ADDRESS, GMAIL_OWNER_ID));
  }
  const stopFills = new StopFillReporter(notifiers);
  const lifecycle = new AccountLifecycle(dispatcher, stopFills);

  for (const [, platform] of platforms) {
    registerCommands(platform, lifecycle);
    platform.setAccountLifecycle?.(lifecycle);
  }

  /*
   * Start platforms first so the bot stays responsive for commands like
   * /strategyList even if a monitor's startup stalls (e.g. a stuck
   * exchange WebSocket during strategy subscription).
   */
  for (const platform of platforms.values()) {
    await platform.start();
  }

  /*
   * Start monitors in the background — do not await, so that a hang in one
   * (e.g. an Alpaca "connection limit exceeded" retry loop) cannot block
   * the others or the command surface.
   */
  lifecycle.watchMonitor.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting watch monitor');
  });

  lifecycle.strategyMonitor.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting strategy monitor');
  });

  stopFills.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting stop-fill reports');
  });

  lifecycle.reportScheduler.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting report scheduler');
  });

  // ponytail: acts for the first owner only, add a user to the action once several owners keep accounts.
  const ownerId = process.env.TELEGRAM_OWNER_IDS?.split(',')[0]?.trim();
  const control = ownerId
    ? listenForControl(json => runControlAction(json, `telegram:${ownerId}`, lifecycle.strategyMonitor))
    : undefined;

  // Graceful shutdown
  const shutdown = async () => {
    try {
      control?.close();
      lifecycle.watchMonitor.stop();
      await lifecycle.strategyMonitor.stop();
      lifecycle.reportScheduler.stop();
      stopFills.stop();

      for (const platform of platforms.values()) {
        await platform.stop();
      }
    } catch (error) {
      logger.error({err: error}, 'Error during shutdown');
    } finally {
      logger.flush();
      process.exit(0);
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
