import {BrokerActionSchema, PairSchema, runBrokerAction} from '@typedtrader/exchange';
import {z} from 'zod';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {strategyRemove} from '../command/strategy/strategyRemove.js';
import {strategyStart} from '../command/strategy/strategyStart.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {Strategy} from '../database/models/Strategy.js';
import {addStrategy} from '../service/addStrategy.js';
import type {StrategyMonitor} from '../service/StrategyMonitor.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';

const Id = z.int().positive();

/** Has to be said for whatever trades on a live account, since there is no dialog to confirm it in. */
const live = z.boolean().optional();

/** What only the bot can do, because its strategies run inside it. Pairs are written like in broker actions. */
const BotActionSchema = z.discriminatedUnion('action', [
  z.strictObject({action: z.literal('account.list')}),
  z.strictObject({action: z.literal('strategy.list')}),
  z.strictObject({
    account: Id,
    action: z.literal('strategy.add'),
    config: z.record(z.string(), z.unknown()).default({}),
    live,
    pair: PairSchema.optional(),
    strategy: z.string(),
  }),
  z.strictObject({action: z.literal('strategy.start'), id: Id, live}),
  z.strictObject({action: z.literal('strategy.remove'), id: Id, live}),
]);

const EnvelopeSchema = z.looseObject({action: z.string()});
const AccountSchema = z.looseObject({account: Id, live});

export type StrategyControl = Pick<StrategyMonitor, 'statusOf' | 'subscribeToStrategy' | 'unsubscribeFromStrategy'>;

function assertLiveIsMeant(account: AccountAttributes, isMeant: boolean | undefined) {
  if (!account.isPaper && !isMeant) {
    throw new Error(`"${account.name}" is a live account. Add "live": true if you mean it.`);
  }
}

function findStrategy(userId: string, id: number, isMeant: boolean | undefined) {
  const row = Strategy.findByUserIdAndId(userId, id);
  if (!row) {
    throw new Error(`Strategy with ID "${id}" not found`);
  }
  assertLiveIsMeant(getAccountOrError(userId, row.accountId), isMeant);
}

async function runBotAction(action: z.output<typeof BotActionSchema>, userId: string, monitor: StrategyControl) {
  switch (action.action) {
    case 'account.list':
      return Account.findByUserId(userId).map(({exchange, id, isPaper, name}) => ({exchange, id, isPaper, name}));
    case 'strategy.list':
      return Strategy.findByAccountIds(Account.findByUserId(userId).map(({id}) => id)).map(row => ({
        account: row.accountId,
        config: z.unknown().parse(JSON.parse(row.config)),
        id: row.id,
        pair: row.pair.replace(',', '/'),
        status: monitor.statusOf(row.id),
        strategy: row.strategyName,
      }));
    case 'strategy.add': {
      assertLiveIsMeant(getAccountOrError(userId, action.account), action.live);
      const {row} = addStrategy(userId, {
        accountId: action.account,
        config: action.config,
        pair: action.pair,
        strategyName: action.strategy,
      });
      try {
        await monitor.subscribeToStrategy(row);
      } catch (error) {
        throw new Error(`Strategy ${row.id} was added but did not start: ${messageOf(error)}`, {cause: error});
      }
      return {id: row.id, status: monitor.statusOf(row.id)};
    }
    case 'strategy.start': {
      findStrategy(userId, action.id, action.live);
      const message = await strategyStart(`${action.id}`, userId, monitor);
      const status = monitor.statusOf(action.id);
      if (status !== 'running') {
        throw new Error(message);
      }
      return {id: action.id, message, status};
    }
    case 'strategy.remove': {
      findStrategy(userId, action.id, action.live);
      const {message, strategyId} = await strategyRemove(`${action.id}`, userId, id =>
        monitor.unsubscribeFromStrategy(id)
      );
      if (strategyId === undefined) {
        throw new Error(message);
      }
      return {id: strategyId, message};
    }
  }
}

export const messageOf = (error: unknown) =>
  error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error);

/**
 * Runs one action written as JSON for a user: a bot action, or a broker action with the `account` to
 * run it on. Throws, with a message for the user, when it is refused or fails.
 */
export async function runControlAction(json: unknown, userId: string, monitor: StrategyControl): Promise<unknown> {
  const {action} = EnvelopeSchema.parse(json);
  if (action.startsWith('strategy.') || action.startsWith('account.')) {
    return runBotAction(BotActionSchema.parse(json), userId, monitor);
  }

  const {account: accountId, live: isMeant, ...rest} = AccountSchema.parse(json);
  const brokerAction = BrokerActionSchema.parse(rest);
  const account = getAccountOrError(userId, accountId);
  if (brokerAction.action === 'order.cancel' || (brokerAction.action === 'order.place' && !brokerAction.dryRun)) {
    assertLiveIsMeant(account, isMeant);
  }
  return runBrokerAction(getAccountBrokerClient(account), brokerAction);
}
