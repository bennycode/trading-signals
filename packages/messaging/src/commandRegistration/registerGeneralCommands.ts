import {candle, health, price, time, uptime} from '../command/index.js';
import type {MessagingPlatform} from '../platform/index.js';

export function registerHelpCommand(platform: MessagingPlatform): void {
  platform.registerCommand('help', async ctx => {
    const lines = platform.commandList.map((cmd, index) => `${index + 1}. ${cmd}`);
    const answer = `I am supporting the following commands:\n${lines.join('\n')}`;
    await ctx.reply(answer);
  });
}

export function registerStatusCommands(platform: MessagingPlatform): void {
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
}

export function registerAboutCommands(platform: MessagingPlatform): void {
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
