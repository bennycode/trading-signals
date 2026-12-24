import {
  accountAdd,
  accountEdit,
  accountList,
  accountRemove,
  accountTime,
  candle,
  health,
  holdings,
  marketDataList,
  marketDataRemove,
  orderCancel,
  orderList,
  price,
  reportAdd,
  reportList,
  reportRemove,
  strategyAdd,
  strategyConfig,
  strategyCopy,
  strategyList,
  strategyRemove,
  strategyStart,
  strategyState,
  time,
  uptime,
  watchAdd,
  watchList,
  watchRemove,
} from './command/index.js';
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

function registerCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
  platform.registerCommand('help', async ctx => {
    const lines = platform.commandList.map((cmd, index) => `${index + 1}. ${cmd}`);
    const answer = `I am supporting the following commands:\n${lines.join('\n')}`;
    await ctx.reply(answer);
  });

  platform.registerCommand('accountAdd', async ctx => {
    const result = await accountAdd(ctx.content, ctx.senderId, lifecycle);

    if (result) {
      await ctx.reply(result);
    }
  });

  platform.registerCommand('accountEdit', async ctx => {
    const result = await accountEdit(ctx.content, ctx.senderId, lifecycle);
    await ctx.reply(result.message);
  });

  platform.registerCommand('accountList', async ctx => {
    await ctx.reply(await accountList(ctx.senderId));
  });

  platform.registerCommand('accountRemove', async ctx => {
    await ctx.reply(await accountRemove(ctx.content, ctx.senderId, lifecycle));
  });

  platform.registerCommand('accountTime', async ctx => {
    const result = await accountTime(ctx.content, ctx.senderId);

    if (result) {
      await ctx.reply(result);
    }
  });

  platform.registerCommand('marketDataList', async ctx => {
    await ctx.reply(await marketDataList(ctx.senderId));
  });

  platform.registerCommand('marketDataRemove', async ctx => {
    await ctx.reply(await marketDataRemove(ctx.content, ctx.senderId, lifecycle));
  });

  platform.registerCommand('holdings', async ctx => {
    await ctx.reply(await holdings(ctx.content, ctx.senderId));
  });

  platform.registerCommand('orderList', async ctx => {
    await ctx.reply(await orderList(ctx.content, ctx.senderId));
  });

  platform.registerCommand('orderCancel', async ctx => {
    await ctx.reply(await orderCancel(ctx.content, ctx.senderId));
  });

  platform.registerCommand('candle', async ctx => {
    const candleJson = await candle(ctx.content, ctx.senderId);

    if (candleJson) {
      await ctx.reply(candleJson);
    }
  });

  platform.registerCommand('price', async ctx => {
    await ctx.reply(await price(ctx.content, ctx.senderId));
  });

  platform.registerCommand('time', async ctx => {
    await ctx.reply(await time());
  });

  platform.registerCommand('health', async ctx => {
    await ctx.reply(await health());
  });

  platform.registerCommand('uptime', async ctx => {
    await ctx.reply(await uptime());
  });

  platform.registerCommand('watchAdd', async ctx => {
    const result = await watchAdd(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.watch) {
      try {
        await lifecycle.watchMonitor.subscribeToWatch(result.watch);
      } catch (error) {
        logger.error({err: error}, 'Error subscribing to new watch');
      }
    }
  });

  platform.registerCommand('watchList', async ctx => {
    await ctx.reply(await watchList(ctx.senderId));
  });

  platform.registerCommand('watchRemove', async ctx => {
    const result = await watchRemove(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.watchId) {
      lifecycle.watchMonitor.unsubscribeFromWatch(result.watchId);
    }
  });

  platform.registerCommand('strategyAdd', async ctx => {
    const result = await strategyAdd(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.strategy) {
      try {
        await lifecycle.strategyMonitor.subscribeToStrategy(result.strategy);
      } catch (error) {
        logger.error({err: error}, 'Error starting strategy');
      }
    }
  });

  platform.registerCommand('strategyList', async ctx => {
    await ctx.reply(await strategyList(ctx.senderId, id => lifecycle.strategyMonitor.statusOf(id)));
  });

  platform.registerCommand('strategyConfig', async ctx => {
    await ctx.reply(await strategyConfig(ctx.content, ctx.senderId));
  });

  platform.registerCommand('strategyCopy', async ctx => {
    const result = await strategyCopy(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.strategy) {
      try {
        await lifecycle.strategyMonitor.subscribeToStrategy(result.strategy);
      } catch (error) {
        logger.error({err: error}, 'Error starting copied strategy');
      }
    }
  });

  platform.registerCommand('strategyState', async ctx => {
    await ctx.reply(await strategyState(ctx.content, ctx.senderId));
  });

  platform.registerCommand('strategyStart', async ctx => {
    await ctx.reply(await strategyStart(ctx.content, ctx.senderId, lifecycle.strategyMonitor));
  });

  platform.registerCommand('strategyRemove', async ctx => {
    const result = await strategyRemove(ctx.content, ctx.senderId, strategyId =>
      lifecycle.strategyMonitor.unsubscribeFromStrategy(strategyId)
    );
    await ctx.reply(result.message);
  });

  platform.registerCommand('reportAdd', async ctx => {
    const result = await reportAdd(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.report?.intervalMs) {
      try {
        lifecycle.reportScheduler.scheduleReport(result.report, {runImmediately: true});
      } catch (error) {
        logger.error({err: error}, 'Error scheduling report');
      }
    }
  });

  platform.registerCommand('reportList', async ctx => {
    await ctx.reply(await reportList(ctx.senderId));
  });

  platform.registerCommand('reportRemove', async ctx => {
    const result = await reportRemove(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.reportId) {
      lifecycle.reportScheduler.unscheduleReport(result.reportId);
    }
  });

  platform.registerCommand('myAddress', async ctx => {
    await ctx.reply(`Your address is: ${ctx.senderId.split(':').slice(1).join(':')}`);
  });

  platform.registerCommand('yourAddress', async ctx => {
    await ctx.reply(`My address is: ${platform.platformInfo.botAddress}`);
  });

  platform.registerCommand('version', async ctx => {
    /*
     * npm sets this from the package's own package.json for every `npm run` script, including `start:bot` via lerna.
     * Dokku sets GIT_REV on git-push deploys.
     */
    const commit = process.env.GIT_REV ?? 'unknown';
    await ctx.reply(`My version is: ${process.env.npm_package_version ?? 'unknown'} (commit: ${commit.slice(0, 7)})`);
  });
}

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
