import {getAuthenticatedBrokerClient} from '@typedtrader/exchange';
import {buildMarketDataFromAccount, getVerifiedBrokerAccountId} from '../broker/getAccountBrokerClient.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {Strategy} from '../database/models/Strategy.js';
import {Watch} from '../database/models/Watch.js';
import {logger} from '../logger.js';
import type {StopFillReporter} from '../notify/StopFillReporter.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';
import type {PlatformDispatcher} from './PlatformDispatcher.js';
import {ReportScheduler} from './ReportScheduler.js';
import {StrategyMonitor} from './StrategyMonitor.js';
import {WatchMonitor} from './WatchMonitor.js';

type AccountSetup = Pick<
  AccountAttributes,
  'apiKey' | 'apiSecret' | 'exchange' | 'isPaper' | 'marketDataAccountId' | 'name' | 'userId'
>;
type FillSubscriptions = Pick<StopFillReporter, 'stopForAccount' | 'restartForAccount'>;

/** One set of account services shared by startup, commands and interactive wizards. */
export class AccountLifecycle {
  readonly #removing = new Set<number>();
  readonly #stopFills: FillSubscriptions;
  readonly reportScheduler: ReportScheduler;
  readonly strategyMonitor: StrategyMonitor;
  readonly watchMonitor: WatchMonitor;

  constructor(dispatcher: PlatformDispatcher, stopFills: FillSubscriptions) {
    this.#stopFills = stopFills;
    this.reportScheduler = new ReportScheduler(dispatcher);
    this.strategyMonitor = new StrategyMonitor(dispatcher, this.#removing);
    this.watchMonitor = new WatchMonitor(dispatcher, this.#removing);
  }

  #getAvailableAccount(userId: string, accountId: number) {
    const account = getAccountOrError(userId, accountId);
    if (this.#removing.has(accountId)) {
      throw new Error(`Account "${accountId}" is already being removed.`);
    }
    return account;
  }

  async #verifyCredentials({userId, apiKey, apiSecret, exchange, isPaper, marketDataAccountId}: AccountSetup) {
    let marketData;
    if (marketDataAccountId !== null) {
      const source = this.#getAvailableAccount(userId, marketDataAccountId);
      if (source.isPaper !== isPaper) {
        throw new Error('The market-data source and the trading account must both be paper or both be live.');
      }
      marketData = buildMarketDataFromAccount(source);
    }
    const client = await getAuthenticatedBrokerClient(
      {apiKey, apiSecret, exchangeId: exchange, isPaper},
      marketData ? {marketData} : undefined
    );
    return getVerifiedBrokerAccountId(client);
  }

  #watchFills(account: AccountAttributes) {
    void this.#stopFills
      .restartForAccount(account)
      .catch((error: unknown) =>
        logger.error({accountId: account.id, err: error}, 'Failed to start stop-fill reporting')
      );
  }

  async add(setup: AccountSetup) {
    const brokerAccountId = await this.#verifyCredentials(setup);
    if (setup.marketDataAccountId !== null) {
      this.#getAvailableAccount(setup.userId, setup.marketDataAccountId);
    }
    const account = Account.create({...setup, brokerAccountId});
    this.#watchFills(account);
    return account.id;
  }

  /** Both the command and the wizard validate new credentials before changing any running session. */
  async updateCredentials(userId: string, accountId: number, apiKey: string, apiSecret: string) {
    const account = this.#getAvailableAccount(userId, accountId);
    const brokerAccountId = await this.#verifyCredentials({...account, apiKey, apiSecret});

    // Login may take minutes. Keep the final ownership and removal checks adjacent to the write.
    const current = this.#getAvailableAccount(userId, accountId);
    if (current.marketDataAccountId !== account.marketDataAccountId) {
      throw new Error('The market-data account changed during login. Please try again.');
    }
    const consumers = Account.findMarketDataConsumerIds(userId, accountId);
    const updated = Account.update(accountId, {apiKey, apiSecret, brokerAccountId});
    if (!updated) {
      throw new Error(`Account "${accountId}" could not be updated.`);
    }

    // Each consumer's broker captures the feed credentials when it starts.
    for (const id of [accountId, ...consumers]) {
      void Promise.all([this.strategyMonitor.restartForAccount(id), this.watchMonitor.restartForAccount(id)]).catch(
        (error: unknown) => logger.error({accountId: id, err: error}, 'Failed to restart account subscriptions')
      );
    }
    this.#watchFills(updated);
    return updated.name;
  }

  /** An active consumer holds its own copy of this account's market-data credentials. */
  #checkMarketDataConsumers(userId: string, accountId: number) {
    const ids = Account.findMarketDataConsumerIds(userId, accountId);
    const active = Strategy.findByAccountIds(ids)[0] ?? Watch.findByAccountIds(ids)[0];
    if (active) {
      throw new Error(
        `Account "${active.accountId}" still uses this market-data feed. Remove its strategies and watches first.`
      );
    }
  }

  async remove(userId: string, accountId: number) {
    const account = this.#getAvailableAccount(userId, accountId);
    this.#checkMarketDataConsumers(userId, accountId);
    this.#removing.add(accountId);
    try {
      /*
       * The broker credentials and order journal must remain available until cancellations
       * are confirmed. If any stop fails, keep the rows so removal can be retried.
       */
      await this.strategyMonitor.stopForAccount(accountId);
      // Another account may have subscribed while the broker was confirming cancellations.
      this.#checkMarketDataConsumers(userId, accountId);
      this.watchMonitor.stopForAccount(accountId);
      this.#stopFills.stopForAccount(accountId);
      this.reportScheduler.stopForAccount(accountId);
      Account.destroy(accountId);
      return account.name;
    } finally {
      this.#removing.delete(accountId);
    }
  }
}
