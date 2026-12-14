import {describe, it, expect, vi, beforeEach} from 'vitest';
import type {Bot as GrammyBot, Context} from 'grammy';
import type {getAvailableReportNames} from 'trading-strategies';
import type {Account} from '../database/models/Account.js';
import {TelegramPlatform} from './TelegramPlatform.js';
import {lowercaseCommandMiddleware} from './lowercaseCommandMiddleware.js';
import {reportAdd} from '../command/report/reportAdd.js';

/*
 * The captured-handler types describe only the ctx surface the tests drive — enough for the
 * specs to invoke the handlers with plain-object ctx doubles instead of full grammy contexts.
 */
type CapturedCommandHandler = (ctx: {
  from: {id: number} | undefined;
  message: {text: string};
  reply: (text: string) => Promise<void>;
}) => Promise<void>;

type CapturedCallbackQueryHandler = (ctx: {
  answerCallbackQuery: () => Promise<void>;
  editMessageText: (text: string) => Promise<void>;
  from: {id: number} | undefined;
  match: string[];
}) => Promise<void>;

const mockSendMessage = vi.fn();
const mockInit = vi.fn();
const mockStart = vi.fn().mockReturnValue(new Promise(() => {}));
const mockStop = vi.fn();
const mockCommand = vi.fn<(command: string | string[], handler: CapturedCommandHandler) => void>();
const mockCallbackQuery = vi.fn<(pattern: RegExp, handler: CapturedCallbackQueryHandler) => void>();
const mockUse =
  vi.fn<
    (
      middleware: (
        ctx: {chat: {id: number; type: string}; from: {id: number}},
        next: () => Promise<void>
      ) => Promise<void>
    ) => void
  >();
const botInfo = {username: 'testbot'};
const mockedReportAdd = vi.mocked(reportAdd);

vi.mock(import('trading-strategies'), () => ({
  getAvailableReportNames: vi.fn().mockReturnValue([]) as unknown as typeof getAvailableReportNames,
  MESSAGE_BREAK: '\f' as const,
}));

vi.mock(import('../command/report/reportAdd.js'));

const mockFindByUserId = vi.fn<typeof Account.findByUserId>().mockReturnValue([]);
const mockFindByUserIdAndId = vi.fn<typeof Account.findByUserIdAndId>().mockReturnValue(undefined);
vi.mock(import('../database/models/Account.js'), () => ({
  Account: {
    findByUserId: (...args: Parameters<typeof Account.findByUserId>) => mockFindByUserId(...args),
    findByUserIdAndId: (...args: Parameters<typeof Account.findByUserIdAndId>) => mockFindByUserIdAndId(...args),
  } as unknown as typeof Account,
}));

vi.mock(import('@grammyjs/conversations'));

vi.mock(import('grammy'), () => {
  function Bot() {
    return {
      api: {
        config: {use: vi.fn()},
        sendMessage: mockSendMessage,
      },
      get botInfo() {
        return botInfo;
      },
      callbackQuery: mockCallbackQuery,
      command: mockCommand,
      init: mockInit,
      start: mockStart,
      stop: mockStop,
      use: mockUse,
    };
  }

  return {Bot: Bot as unknown as typeof GrammyBot};
});

vi.mock(import('@grammyjs/auto-retry'));

describe('TelegramPlatform', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendMessage.mockResolvedValue(undefined);
  });

  describe('commandList', () => {
    it('returns registered commands with / prefix', () => {
      const platform = new TelegramPlatform('bot-token');

      const handler = vi.fn();

      platform.registerCommand('help', handler);
      platform.registerCommand('price', handler);

      expect(platform.commandList).toContain('/help');
      expect(platform.commandList).toContain('/price');
    });

    it('includes reportAdd when registered', () => {
      const platform = new TelegramPlatform('bot-token');

      platform.registerCommand('reportAdd', vi.fn());

      expect(platform.commandList).toContain('/reportAdd');
    });

    it('includes the self-registered trade commands even before registerCommand is called', () => {
      const platform = new TelegramPlatform('bot-token');

      /*
       * Trade commands register themselves in the TelegramPlatform constructor
       * because their wizards depend on grammy + the conversations plugin.
       */
      expect(platform.commandList).toEqual(
        expect.arrayContaining(['/buyMarket', '/sellMarket', '/buyLimit', '/sellLimit'])
      );
    });
  });

  describe('registerCommand', () => {
    const findRegisteredCallbackQuery = (pattern: string) => {
      const call = mockCallbackQuery.mock.calls.find(
        ([regex]) => regex instanceof RegExp && regex.source.includes(pattern)
      );
      if (!call) {
        throw new Error(`bot.callbackQuery was never called with pattern "${pattern}"`);
      }
      return call[1];
    };

    it('stores the command handler and registers it with the bot', () => {
      const platform = new TelegramPlatform('bot-token');

      const handler = vi.fn();

      platform.registerCommand('help', handler);

      expect(platform.commandList).toContain('/help');
      expect(mockCommand).toHaveBeenCalledWith(['help'], expect.any(Function));
    });

    it('registers reportAdd with inline keyboard buttons instead of regular command', () => {
      const platform = new TelegramPlatform('bot-token');

      platform.registerCommand('reportAdd', vi.fn());

      /*
       * reportAdd uses bot.command and bot.callbackQuery, not the generic handler path.
       * grammY only accepts lowercase command names, so the registration uses 'reportadd'
       * while the display name stays camelCase.
       */
      expect(mockCommand).toHaveBeenCalledWith('reportadd', expect.any(Function));
      expect(mockCallbackQuery).toHaveBeenCalledWith(expect.any(RegExp), expect.any(Function));
    });

    it('handles malformed schedule interval callback payloads without throwing', async () => {
      const platform = new TelegramPlatform('bot-token', '123');

      const {getAvailableReportNames} = await import('trading-strategies');
      vi.mocked(getAvailableReportNames).mockReturnValue(['rsi']);

      platform.registerCommand('reportAdd', vi.fn());

      const callback = findRegisteredCallbackQuery('reportinterval');
      const ctx = {
        answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
        editMessageText: vi.fn().mockResolvedValue(undefined),
        from: {id: 123},
        match: ['', 'not-an-interval', 'rsi'],
      };

      await callback(ctx);

      expect(ctx.editMessageText).toHaveBeenCalledWith(
        'Invalid interval "not-an-interval". Please select one of: 1m, 1h, 6h, 12h, 1d, 1w.'
      );
      expect(mockedReportAdd).not.toHaveBeenCalled();
    });

    describe('report wizard callback auth', () => {
      const buildCtx = (senderId: number, match: string[]) => ({
        answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
        editMessageText: vi.fn().mockResolvedValue(undefined),
        from: {id: senderId},
        match,
      });

      it('drops the report-pick callback when the sender is not an owner', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('report:');
        const ctx = buildCtx(999, ['', 'rsi']);

        await callback(ctx);

        expect(ctx.editMessageText).not.toHaveBeenCalled();
        expect(mockFindByUserId).not.toHaveBeenCalled();
      });

      it('drops the account-pick callback when the sender is not an owner', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('reportaccount:');
        const ctx = buildCtx(999, ['', '42', 'rsi']);

        await callback(ctx);

        expect(ctx.editMessageText).not.toHaveBeenCalled();
        expect(mockFindByUserIdAndId).not.toHaveBeenCalled();
      });

      it('drops the run-once callback when the sender is not an owner', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('reportmode:');
        const ctx = buildCtx(999, ['', 'rsi']);

        await callback(ctx);

        expect(mockedReportAdd).not.toHaveBeenCalled();
      });

      it('rejects report names not in the whitelist', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        const {getAvailableReportNames} = await import('trading-strategies');
        vi.mocked(getAvailableReportNames).mockReturnValue(['rsi']);

        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('report:');
        const ctx = buildCtx(111, ['', '../../etc/passwd']);

        await callback(ctx);

        expect(ctx.editMessageText).toHaveBeenCalledWith('Unknown report "../../etc/passwd".');
        expect(mockFindByUserId).not.toHaveBeenCalled();
      });

      it('rejects account IDs that do not belong to the sender', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        const {getAvailableReportNames} = await import('trading-strategies');
        vi.mocked(getAvailableReportNames).mockReturnValue(['rsi']);
        // Sender 111 → no account 42 for them.
        mockFindByUserIdAndId.mockReturnValue(undefined);

        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('reportaccount:');
        const ctx = buildCtx(111, ['', '42', 'rsi']);

        await callback(ctx);

        expect(mockFindByUserIdAndId).toHaveBeenCalledWith('telegram:111', 42);
        expect(ctx.editMessageText).toHaveBeenCalledWith('Account not found.');
      });

      it('rejects run-once payloads that carry an unknown report name', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        const {getAvailableReportNames} = await import('trading-strategies');
        vi.mocked(getAvailableReportNames).mockReturnValue(['rsi']);

        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('reportmode:');
        const ctx = buildCtx(111, ['', 'bogus-report']);

        await callback(ctx);

        expect(ctx.editMessageText).toHaveBeenCalledWith('Unknown report "bogus-report".');
        expect(mockedReportAdd).not.toHaveBeenCalled();
      });

      it('rejects run-once payloads that carry an account not owned by the sender', async () => {
        const platform = new TelegramPlatform('bot-token', '111');
        const {getAvailableReportNames} = await import('trading-strategies');
        vi.mocked(getAvailableReportNames).mockReturnValue(['rsi']);
        mockFindByUserIdAndId.mockReturnValue(undefined);

        platform.registerCommand('reportAdd', vi.fn());

        const callback = findRegisteredCallbackQuery('reportmode:');
        const ctx = buildCtx(111, ['', 'rsi 999']);

        await callback(ctx);

        expect(mockFindByUserIdAndId).toHaveBeenCalledWith('telegram:111', 999);
        expect(ctx.editMessageText).toHaveBeenCalledWith('Account not found.');
        expect(mockedReportAdd).not.toHaveBeenCalled();
      });
    });
  });

  describe('sendMessage', () => {
    it('strips the telegram: prefix and sends as HTML', async () => {
      const platform = new TelegramPlatform('bot-token');

      await platform.sendMessage('telegram:123456', 'Hello!');

      expect(mockSendMessage).toHaveBeenCalledWith('123456', 'Hello!', {parse_mode: 'HTML'});
    });

    it('converts **bold** markdown to <b> HTML tags', async () => {
      const platform = new TelegramPlatform('bot-token');

      await platform.sendMessage('telegram:123456', '**Report:** 5 items');

      expect(mockSendMessage).toHaveBeenCalledWith('123456', '<b>Report:</b> 5 items', {parse_mode: 'HTML'});
    });

    it('propagates API send errors instead of silently falling back to plaintext', async () => {
      const platform = new TelegramPlatform('bot-token');

      /*
       * Anything that escapes the `@grammyjs/auto-retry` budget — transport error,
       * Telegram rejection, rate-limit exhaustion — should reach the caller.
       */
      mockSendMessage.mockRejectedValueOnce(new Error('read ECONNRESET'));

      await expect(platform.sendMessage('telegram:123456', 'Hello world')).rejects.toThrow('read ECONNRESET');

      // Only the HTML send is attempted; no silent plaintext retry.
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    it('passes the raw chat ID when no prefix is present', async () => {
      const platform = new TelegramPlatform('bot-token');

      await platform.sendMessage('789', 'Hello!');

      expect(mockSendMessage).toHaveBeenCalledWith('789', 'Hello!', {parse_mode: 'HTML'});
    });
  });

  describe('start', () => {
    it('initializes the bot and populates platformInfo before starting polling', async () => {
      const platform = new TelegramPlatform('bot-token', '111');

      const callOrder: string[] = [];
      mockInit.mockImplementation(async () => {
        callOrder.push('init');
      });
      mockStart.mockImplementationOnce(() => {
        callOrder.push('start');
        return new Promise(() => {});
      });

      await platform.start();

      expect(callOrder).toEqual(['init', 'start']);
      expect(mockStart).toHaveBeenCalledWith({drop_pending_updates: true});
      expect(platform.platformInfo).toEqual({
        botAddress: '@testbot',
      });
    });

    it.each([undefined, '', ' , , '])('refuses to start without owner IDs (%j)', async ownerIds => {
      const platform = new TelegramPlatform('bot-token', ownerIds);

      await expect(platform.start()).rejects.toThrow('TELEGRAM_OWNER_IDS is unset or empty');
      expect(mockInit, 'the bot never connects, so nobody can reach it').not.toHaveBeenCalled();
      expect(mockStart).not.toHaveBeenCalled();
    });
  });

  describe('auth middleware', () => {
    /*
     * `bot.command(name, handler)` is called both by the constructor (for
     * self-registered trade commands) and by each `registerCommand` call, so
     * `mockCommand.mock.calls[0]` is no longer the command under test.
     * Look up the callback by matching the first argument instead.
     */
    const findRegisteredCallback = (commandName: string) => {
      const call = mockCommand.mock.calls.find(([names]) => {
        if (Array.isArray(names)) {
          return names.includes(commandName);
        }
        return names === commandName;
      });
      if (!call) {
        throw new Error(`bot.command was never called with "${commandName}"`);
      }
      return call[1];
    };

    const findAuthMiddleware = () => {
      const middleware = mockUse.mock.calls[1]?.[0];
      if (typeof middleware !== 'function') {
        throw new Error('authorization middleware was not registered');
      }
      return middleware;
    };

    it.each([
      {chat: {id: -100, type: 'group'}, label: 'group'},
      {chat: {id: -200, type: 'supergroup'}, label: 'supergroup'},
      {chat: {id: 222, type: 'private'}, label: 'another private chat'},
    ])('blocks owner updates from $label before conversations run', async ({chat}) => {
      new TelegramPlatform('bot-token', '111');
      const next = vi.fn().mockResolvedValue(undefined);

      await findAuthMiddleware()({chat, from: {id: 111}}, next);

      expect(next).not.toHaveBeenCalled();
    });

    it('allows owner updates from their one-to-one private chat', async () => {
      new TelegramPlatform('bot-token', '111');
      const next = vi.fn().mockResolvedValue(undefined);

      await findAuthMiddleware()({chat: {id: 111, type: 'private'}, from: {id: 111}}, next);

      expect(next).toHaveBeenCalledOnce();
    });

    it('blocks unauthorized senders when ownerIds is set', async () => {
      const platform = new TelegramPlatform('bot-token', '111,222');

      const handler = vi.fn();

      platform.registerCommand('help', handler);

      const registeredCallback = findRegisteredCallback('help');

      const ctxUnauthorized = {
        from: {id: 999},
        message: {text: '/help'},
        reply: vi.fn(),
      };

      await registeredCallback(ctxUnauthorized);

      expect(handler).not.toHaveBeenCalled();
    });

    it('allows authorized senders when ownerIds is set', async () => {
      const platform = new TelegramPlatform('bot-token', '111,222');

      const handler = vi.fn().mockResolvedValue(undefined);

      platform.registerCommand('help', handler);

      const registeredCallback = findRegisteredCallback('help');

      const ctxAuthorized = {
        from: {id: 111},
        message: {text: '/help'},
        reply: vi.fn(),
      };

      await registeredCallback(ctxAuthorized);

      expect(handler).toHaveBeenCalledOnce();
    });

    it.each([undefined, ' ', ',', ' , , '])('rejects every sender without owner IDs (%j)', async ownerIds => {
      const platform = new TelegramPlatform('bot-token', ownerIds);

      const handler = vi.fn().mockResolvedValue(undefined);

      platform.registerCommand('help', handler);

      const registeredCallback = findRegisteredCallback('help');

      const ctxAnySender = {
        from: {id: 999},
        message: {text: '/help'},
        reply: vi.fn(),
      };

      await registeredCallback(ctxAnySender);

      expect(handler, 'an empty owner list authorizes nobody instead of everybody').not.toHaveBeenCalled();
    });

    it('silently drops updates with no sender', async () => {
      const platform = new TelegramPlatform('bot-token', '111');

      const handler = vi.fn();

      platform.registerCommand('help', handler);

      const registeredCallback = findRegisteredCallback('help');

      const ctxNoFrom = {
        from: undefined,
        message: {text: '/help'},
        reply: vi.fn().mockResolvedValue(undefined),
      };

      await registeredCallback(ctxNoFrom);

      expect(handler).not.toHaveBeenCalled();
      expect(ctxNoFrom.reply).not.toHaveBeenCalled();
    });
  });

  describe('lowercaseCommandMiddleware', () => {
    function buildCtx(text: string): Context {
      return {
        message: {
          entities: [{length: (text.split(' ')[0] ?? text).length, offset: 0, type: 'bot_command'}],
          text,
        },
      } as unknown as Context;
    }

    it('lowercases a mixed-case command', async () => {
      const ctx = buildCtx('/ReportAdd');
      await lowercaseCommandMiddleware(ctx, async () => {});
      expect(ctx.message?.text).toBe('/reportadd');
    });

    it('lowercases an all-caps command', async () => {
      const ctx = buildCtx('/REPORTADD');
      await lowercaseCommandMiddleware(ctx, async () => {});
      expect(ctx.message?.text).toBe('/reportadd');
    });

    it('lowercases a chaotic casing', async () => {
      const ctx = buildCtx('/repOrTADd');
      await lowercaseCommandMiddleware(ctx, async () => {});
      expect(ctx.message?.text).toBe('/reportadd');
    });

    it('preserves the @botname suffix verbatim', async () => {
      const ctx = buildCtx('/ReportAdd@MyBot');
      await lowercaseCommandMiddleware(ctx, async () => {});
      expect(ctx.message?.text).toBe('/reportadd@MyBot');
    });

    it('preserves arguments after the command', async () => {
      const ctx = buildCtx('/BuyMarket AAPL,USD 100');
      await lowercaseCommandMiddleware(ctx, async () => {});
      expect(ctx.message?.text).toBe('/buymarket AAPL,USD 100');
    });

    it('is a no-op when no bot_command entity is present', async () => {
      const ctx = {message: {entities: [], text: 'hello world'}} as unknown as Context;
      await lowercaseCommandMiddleware(ctx, async () => {});
      expect(ctx.message?.text).toBe('hello world');
    });

    it('calls next exactly once', async () => {
      const ctx = buildCtx('/help');
      const next = vi.fn().mockResolvedValue(undefined);
      await lowercaseCommandMiddleware(ctx, next);
      expect(next).toHaveBeenCalledOnce();
    });
  });
});
