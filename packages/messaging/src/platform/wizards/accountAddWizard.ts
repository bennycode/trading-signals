import {AlpacaBroker, IbkrBroker, Trading212Broker, getAuthenticatedBrokerClient} from '@typedtrader/exchange';
import {buildMarketDataFromAccount, getVerifiedBrokerAccountId} from '../../broker/getAccountBrokerClient.js';
import {Account} from '../../database/models/Account.js';
import {logger} from '../../logger.js';
import {
  deleteSecretMessages,
  inlineKeyboard,
  waitForTextOrCancel,
  type InlineButton,
  type WizardContext,
  type WizardConversation,
} from './shared.js';

/**
 * Brokers that bring no market-data feed of their own and therefore must reuse another
 * account's credentials for candles. Currently only Trading212.
 */
const EXCHANGES_WITHOUT_MARKET_DATA: readonly string[] = [Trading212Broker.NAME];

export interface AccountAddWizardArgs {
  userId: string;
}

const EXCHANGES = [AlpacaBroker.NAME, Trading212Broker.NAME, IbkrBroker.NAME] as const;

const DEFAULT_CREDENTIAL_LABELS = {key: 'API key', secret: 'API secret'} as const;

/**
 * What the stored credential pair is called, for brokers where it is not an API key.
 *
 * IBKR issues none: the Client Portal Gateway holds a logged-in session and signs requests itself,
 * so the pair it needs is a username and password, and asking for an "API key" would be asking for
 * something that does not exist.
 *
 * Which username matters. IBKR gives the paper account its own, separate from the live one, and
 * the Web API has no switch between them — the credentials entered here are what decide the
 * environment, so the mode picked a moment ago has to be in the prompt or the wrong pair gets
 * typed in.
 */
function credentialLabels(exchange: string, isPaper: boolean): {key: string; secret: string} {
  if (exchange !== IbkrBroker.NAME) {
    return DEFAULT_CREDENTIAL_LABELS;
  }

  return isPaper
    ? {key: 'IBKR paper trading username', secret: 'IBKR paper trading password'}
    : {key: 'IBKR Pro username', secret: 'IBKR Pro password'};
}

export function makeAccountAddWizard() {
  return async function accountAddWizard(
    conversation: WizardConversation,
    ctx: WizardContext,
    args: AccountAddWizardArgs
  ): Promise<void> {
    const exchangeButtons: InlineButton[][] = EXCHANGES.map(name => [
      {callback_data: `accountadd:ex:${name}`, text: name},
    ]);
    await ctx.reply('Pick an exchange:', inlineKeyboard(exchangeButtons));

    const exchangeCb = await conversation.waitForCallbackQuery(EXCHANGES.map(n => `accountadd:ex:${n}`));
    await exchangeCb.answerCallbackQuery();
    // The buttons only offer the brokers this bot knows, so the pick is one of them.
    const [defaultExchange = 'alpaca'] = EXCHANGES;
    const picked = typeof exchangeCb.match === 'string' ? exchangeCb.match.split(':')[2] : undefined;
    const exchange = picked ?? defaultExchange;

    await exchangeCb.editMessageText(
      `Broker: ${exchange}\nChoose account mode:`,
      inlineKeyboard([
        [
          {callback_data: 'accountadd:mode:paper', text: '📝 Paper'},
          {callback_data: 'accountadd:mode:live', text: '💵 Live'},
        ],
      ])
    );

    const modeCb = await conversation.waitForCallbackQuery(['accountadd:mode:paper', 'accountadd:mode:live']);
    await modeCb.answerCallbackQuery();
    const isPaper = modeCb.match === 'accountadd:mode:paper';
    const activeCb = modeCb;

    const header = `Broker: ${exchange}\nMode: ${isPaper ? 'Paper' : 'Live'}`;

    /*
     * Brokers without their own market-data feed (e.g. Trading212) reuse another account's
     * credentials for candles. Ask which existing account should serve as that data source.
     */
    let marketDataAccountId: number | null = null;
    if (EXCHANGES_WITHOUT_MARKET_DATA.includes(exchange)) {
      /*
       * The data source must run in the same mode: Alpaca serves data from different
       * environments (data.sandbox vs data.alpaca) and keys for paper vs live, so a paper
       * account can only feed a paper account and likewise for live.
       */
      const modeLabel = isPaper ? 'Paper' : 'Live';
      const dataSourceAccounts = await conversation.external(() =>
        Account.findByUserId(args.userId).filter(
          candidate => candidate.exchange === AlpacaBroker.NAME && candidate.isPaper === isPaper
        )
      );

      if (dataSourceAccounts.length === 0) {
        await activeCb.editMessageText(
          `${exchange} has no market data of its own and needs an existing ${modeLabel} ${AlpacaBroker.NAME} account as its data source.\n\nAdd a ${modeLabel} ${AlpacaBroker.NAME} account first, then re-run /accountAdd.`
        );
        return;
      }

      const dataSourceButtons: InlineButton[][] = dataSourceAccounts.map(candidate => [
        {
          callback_data: `accountadd:mds:${candidate.id}`,
          text: `${candidate.name} (${candidate.isPaper ? 'Paper' : 'Live'})`,
        },
      ]);
      await activeCb.editMessageText(
        `${header}\n\nPick the account to use for market data:`,
        inlineKeyboard(dataSourceButtons)
      );

      const dataSourceCb = await conversation.waitForCallbackQuery(
        dataSourceAccounts.map(candidate => `accountadd:mds:${candidate.id}`)
      );
      await dataSourceCb.answerCallbackQuery();
      const pickedSource = typeof dataSourceCb.match === 'string' ? dataSourceCb.match.split(':')[2] : undefined;
      marketDataAccountId = pickedSource === undefined ? (dataSourceAccounts[0]?.id ?? null) : Number(pickedSource);

      await dataSourceCb.editMessageText(`${header}\n\nSend a name for this account:`);
    } else {
      await activeCb.editMessageText(`${header}\n\nSend a name for this account:`);
    }

    const nameResp = await waitForTextOrCancel(conversation, ctx);
    if (nameResp.cancelled) {
      return;
    }
    const name = nameResp.text;
    if (!name) {
      await ctx.reply('Account name cannot be empty. Aborted.');
      return;
    }

    const labels = credentialLabels(exchange, isPaper);

    await ctx.reply(`Send the ${labels.key} (the message will be deleted after receipt):`);
    const apiKeyCtx = await conversation.waitFor('message:text');
    const apiKey = apiKeyCtx.msg.text.trim();
    const apiKeyChatId = apiKeyCtx.msg.chat.id;
    const apiKeyMessageId = apiKeyCtx.msg.message_id;
    if (apiKey.startsWith('/')) {
      await ctx.api.deleteMessage(apiKeyChatId, apiKeyMessageId).catch(() => {});
      await ctx.reply('Wizard cancelled. Resend your command to start fresh.');
      return;
    }

    await ctx.reply(`Send the ${labels.secret} (the message will be deleted after receipt):`);
    const apiSecretCtx = await conversation.waitFor('message:text');
    const apiSecret = apiSecretCtx.msg.text.trim();
    const apiSecretChatId = apiSecretCtx.msg.chat.id;
    const apiSecretMessageId = apiSecretCtx.msg.message_id;
    if (apiSecret.startsWith('/')) {
      await ctx.api.deleteMessage(apiKeyChatId, apiKeyMessageId).catch(() => {});
      await ctx.api.deleteMessage(apiSecretChatId, apiSecretMessageId).catch(() => {});
      await ctx.reply('Wizard cancelled. Resend your command to start fresh.');
      return;
    }

    await deleteSecretMessages(conversation, ctx, 'accountAdd', [
      {chatId: apiKeyChatId, label: labels.key, messageId: apiKeyMessageId},
      {chatId: apiSecretChatId, label: labels.secret, messageId: apiSecretMessageId},
    ]);

    /*
     * Verifying IBKR is not a request but a gateway launch: it downloads the Client Portal
     * Gateway on first use, drives its login form, and then waits on a second factor. Saying so
     * first, because otherwise the wizard looks hung for the minutes that takes.
     */
    if (exchange === IbkrBroker.NAME) {
      await ctx.reply(
        `Starting the IBKR Client Portal Gateway and logging in as this ${isPaper ? 'paper' : 'live'} user. The gateway is downloaded on first use, and IBKR then asks for your second factor — approve it on your phone. This can take a few minutes.`
      );
    }

    await ctx.reply('Validating credentials…');

    const result = await conversation.external(async () => {
      try {
        /*
         * Feed-less brokers need their referenced data source wired in, otherwise the
         * connection test (and every later candle call) fails to construct a client.
         */
        let marketData;
        if (marketDataAccountId !== null) {
          const source = Account.findByUserIdAndId(args.userId, marketDataAccountId);
          if (!source) {
            return {error: 'Selected market-data account was not found.', ok: false as const};
          }
          marketData = buildMarketDataFromAccount(source);
        }

        const client = await getAuthenticatedBrokerClient(
          {apiKey, apiSecret, exchangeId: exchange, isPaper},
          marketData ? {marketData} : undefined
        );
        const brokerAccountId = await getVerifiedBrokerAccountId(client);
        const account = Account.create({
          apiKey,
          apiSecret,
          brokerAccountId,
          exchange,
          isPaper,
          marketDataAccountId,
          name,
          userId: args.userId,
        });
        return {id: account.id, ok: true as const};
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        logger.error({err: error}, 'accountAdd wizard failed');
        return {error: message, ok: false as const};
      }
    });

    if (result.ok) {
      await ctx.reply(`Account created (ID: ${result.id}). Connection test passed.`);
    } else {
      await ctx.reply(`Error creating account: ${result.error}`);
    }
  };
}
