import type {TradingPair} from '@typedtrader/exchange';
import {getQuote, OrderSide} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../../broker/getAccountBrokerClient.js';
import {describeCost} from '../../command/describeCost.js';
import {Account} from '../../database/models/Account.js';
import {inlineKeyboard} from './shared.js';
import {type TradeArgs, type TradeCommandName, tradeCommandShape} from './tradeCommand.js';

/*
 * Display (camelCase) names shown in `/help` and usage errors. grammY
 * registration uses the lowercased form so command matching stays
 * case-insensitive via the middleware installed in the constructor.
 */

export function buildTradeActionLabel(
  cmd: TradeCommandName,
  pair: TradingPair,
  quantity: string,
  limitPrice?: string | undefined
) {
  const {isLimit, side} = tradeCommandShape(cmd);
  const sideLabel = side === OrderSide.BUY ? 'BUY' : 'SELL';
  const kindLabel = isLimit ? 'LIMIT' : 'MARKET';
  if (isLimit && limitPrice !== undefined) {
    return `${kindLabel} ${sideLabel} ${quantity} ${pair.base} @ ${limitPrice} ${pair.counter}`;
  }
  return `${kindLabel} ${sideLabel} ${quantity} ${pair.base}`;
}

export async function buildTradeConfirmation(
  userId: string,
  args: TradeArgs,
  pair: TradingPair,
  accountId: number
): Promise<{text: string; keyboard: ReturnType<typeof inlineKeyboard>}> {
  const account = Account.findByUserIdAndId(userId, accountId);
  if (!account) {
    return {
      keyboard: inlineKeyboard([]),
      text: `Account "${accountId}" not found. Run the command again.`,
    };
  }

  const actionLabel = buildTradeActionLabel(args.cmd, pair, args.quantity, args.limitPrice);

  const client = getAccountBrokerClient(account);
  /*
   * Fetch current price as confirmation context. Failure is non-fatal —
   * the user still sees the action and can confirm without the price hint.
   */
  let priceContext = '';
  try {
    priceContext = `\nCurrent ~${(await getQuote(client, pair)).price} ${pair.counter}`;
  } catch {
    // Ignore — price context is best-effort.
  }

  const cost = await describeCost(client, pair, {
    limit: args.limitPrice,
    side: tradeCommandShape(args.cmd).side,
    size: args.quantity,
  });
  const text = `${actionLabel}\nAccount: ${account.name}${priceContext}\n${cost}\n\nProceed?`;
  const keyboard = inlineKeyboard([
    [
      {callback_data: 'trade:cnf:y', text: '✓ Yes, place order'},
      {callback_data: 'trade:cnf:n', text: '✗ Cancel'},
    ],
  ]);

  return {keyboard, text};
}
