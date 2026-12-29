import {watchAdd, watchList, watchRemove} from '../command/index.js';
import {logger} from '../logger.js';
import type {MessagingPlatform} from '../platform/index.js';
import type {AccountLifecycle} from '../service/index.js';

export function registerWatchCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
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
}
