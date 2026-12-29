import {
  strategyAdd,
  strategyConfig,
  strategyCopy,
  strategyList,
  strategyRemove,
  strategyStart,
  strategyState,
} from '../command/index.js';
import {logger} from '../logger.js';
import type {MessagingPlatform} from '../platform/index.js';
import type {AccountLifecycle} from '../service/index.js';

export function registerStrategyCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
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
}
