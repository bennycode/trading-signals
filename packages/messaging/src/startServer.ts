import {
  accountAdd,
  accountEdit,
  accountList,
  accountRemove,
  accountTime,
  candle,
  health,
  price,
  reportAdd,
  reportList,
  reportRemove,
  strategyAdd,
  strategyConfig,
  strategyCopy,
  strategyList,
  strategyRemove,
  strategyState,
  time,
  uptime,
  watchAdd,
  watchList,
  watchRemove,
} from './command/index.js';
import {initializeDatabase} from './database/initializeDatabase.js';
import {logger} from './logger.js';
import nodemailer from 'nodemailer';
import {ChatNotifier} from './notify/ChatNotifier.js';
import {EmailNotifier} from './notify/EmailNotifier.js';
import type {Notifier} from './notify/Notifier.js';
import {StopFillReporter} from './notify/StopFillReporter.js';
import type {MessagingPlatform} from './platform/index.js';
import {TelegramPlatform} from './platform/TelegramPlatform.js';
import {
  PlatformDispatcher,
  ReportScheduler,
  StrategyMonitor,
  WatchMonitor,
  restartAccountSessions,
} from './service/index.js';

interface Monitors {
  watchMonitor: WatchMonitor;
  strategyMonitor: StrategyMonitor;
  reportScheduler: ReportScheduler;
}

function registerCommands(platform: MessagingPlatform, monitors: Monitors): void {
  platform.registerCommand('help', async ctx => {
    const lines = platform.commandList.map((cmd, index) => `${index + 1}. ${cmd}`);
    const answer = `I am supporting the following commands:\n${lines.join('\n')}`;
    await ctx.reply(answer);
  });

  platform.registerCommand('accountAdd', async ctx => {
    const result = await accountAdd(ctx.content, ctx.senderId);

    if (result) {
      await ctx.reply(result);
    }
  });

  platform.registerCommand('accountEdit', async ctx => {
    const result = await accountEdit(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.accountId !== undefined) {
      await restartAccountSessions(result.accountId, monitors.strategyMonitor, monitors.watchMonitor);
    }
  });

  platform.registerCommand('accountList', async ctx => {
    await ctx.reply(await accountList(ctx.senderId));
  });

  platform.registerCommand('accountRemove', async ctx => {
    const result = await accountRemove(ctx.content, ctx.senderId);

    if (result) {
      await ctx.reply(result);
    }
  });

  platform.registerCommand('accountTime', async ctx => {
    const result = await accountTime(ctx.content, ctx.senderId);

    if (result) {
      await ctx.reply(result);
    }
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
        await monitors.watchMonitor.subscribeToWatch(result.watch);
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
      monitors.watchMonitor.unsubscribeFromWatch(result.watchId);
    }
  });

  platform.registerCommand('strategyAdd', async ctx => {
    const result = await strategyAdd(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.strategy) {
      try {
        await monitors.strategyMonitor.subscribeToStrategy(result.strategy);
      } catch (error) {
        logger.error({err: error}, 'Error starting strategy');
      }
    }
  });

  platform.registerCommand('strategyList', async ctx => {
    await ctx.reply(await strategyList(ctx.senderId));
  });

  platform.registerCommand('strategyConfig', async ctx => {
    await ctx.reply(await strategyConfig(ctx.content, ctx.senderId));
  });

  platform.registerCommand('strategyCopy', async ctx => {
    const result = await strategyCopy(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.strategy) {
      try {
        await monitors.strategyMonitor.subscribeToStrategy(result.strategy);
      } catch (error) {
        logger.error({err: error}, 'Error starting copied strategy');
      }
    }
  });

  platform.registerCommand('strategyState', async ctx => {
    await ctx.reply(await strategyState(ctx.content, ctx.senderId));
  });

  platform.registerCommand('strategyRemove', async ctx => {
    const result = await strategyRemove(ctx.content, ctx.senderId, strategyId =>
      monitors.strategyMonitor.unsubscribeFromStrategy(strategyId)
    );
    await ctx.reply(result.message);
  });

  platform.registerCommand('reportAdd', async ctx => {
    const result = await reportAdd(ctx.content, ctx.senderId);
    await ctx.reply(result.message);

    if (result.report?.intervalMs) {
      try {
        monitors.reportScheduler.scheduleReport(result.report, {runImmediately: true});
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
      monitors.reportScheduler.unscheduleReport(result.reportId);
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
  const monitors: Monitors = {
    reportScheduler: new ReportScheduler(dispatcher),
    strategyMonitor: new StrategyMonitor(dispatcher),
    watchMonitor: new WatchMonitor(dispatcher),
  };

  for (const [, platform] of platforms) {
    registerCommands(platform, monitors);
    platform.setReportScheduler?.(monitors.reportScheduler);
    platform.setWatchMonitor?.(monitors.watchMonitor);
    platform.setStrategyMonitor?.(monitors.strategyMonitor);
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
  monitors.watchMonitor.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting watch monitor');
  });

  monitors.strategyMonitor.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting strategy monitor');
  });

  // Every channel a stop fill is told through; adding one is a line here.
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
  stopFills.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting stop-fill reports');
  });

  monitors.reportScheduler.start().catch((error: unknown) => {
    logger.error({err: error}, 'Error starting report scheduler');
  });

  // Graceful shutdown
  const shutdown = async () => {
    try {
      monitors.watchMonitor.stop();
      await monitors.strategyMonitor.stop();
      monitors.reportScheduler.stop();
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
