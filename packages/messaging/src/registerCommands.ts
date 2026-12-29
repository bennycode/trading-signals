import {
  accountAdd,
  accountEdit,
  accountList,
  accountRemove,
  accountTime,
  candle,
  health,
  holdings,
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
import {logger} from './logger.js';
import type {MessagingPlatform} from './platform/index.js';
import type {AccountLifecycle} from './service/index.js';

export function registerCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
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
