import {
  accountAdd,
  accountEdit,
  accountList,
  accountRemove,
  accountTime,
  holdings,
  marketDataList,
  marketDataRemove,
  orderCancel,
  orderList,
} from '../command/index.js';
import type {MessagingPlatform} from '../platform/index.js';
import type {AccountLifecycle} from '../service/index.js';

export function registerAccountCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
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
}
