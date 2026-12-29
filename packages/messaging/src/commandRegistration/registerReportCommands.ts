import {reportAdd, reportList, reportRemove} from '../command/index.js';
import {logger} from '../logger.js';
import type {MessagingPlatform} from '../platform/index.js';
import type {AccountLifecycle} from '../service/index.js';

export function registerReportCommands(platform: MessagingPlatform, lifecycle: AccountLifecycle): void {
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
}
