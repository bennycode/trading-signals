import type {Context} from 'grammy';
import {z} from 'zod';
import {OrderSide, TradingPair} from '@typedtrader/exchange';

/*
 * Display (camelCase) names shown in `/help` and usage errors. grammY
 * registration uses the lowercased form so command matching stays
 * case-insensitive via the middleware installed in the constructor.
 */
export const TRADE_COMMAND_NAMES = ['buyMarket', 'sellMarket', 'buyLimit', 'sellLimit'] as const;

export type TradeCommandName = (typeof TRADE_COMMAND_NAMES)[number];

interface TradeCommandShape {
  side: OrderSide;
  isLimit: boolean;
}

export function tradeCommandShape(name: TradeCommandName): TradeCommandShape {
  switch (name) {
    case 'buyMarket':
      return {isLimit: false, side: OrderSide.BUY};
    case 'sellMarket':
      return {isLimit: false, side: OrderSide.SELL};
    case 'buyLimit':
      return {isLimit: true, side: OrderSide.BUY};
    case 'sellLimit':
      return {isLimit: true, side: OrderSide.SELL};
  }
}

const positiveNumber = z.coerce.number().positive().finite();

export interface TradeArgs {
  cmd: TradeCommandName;
  pairStr: string;
  quantity: string;
  /** Undefined for market orders, positive-number string for limit orders. */
  limitPrice?: string | undefined;
}

/**
 * Parses the raw text following a /buymarket / /sellmarket / /buylimit / /selllimit
 * command into validated args. Returns `null` and replies with the usage error if
 * anything is off — the caller can just return early.
 */
export async function parseTradeCommandInput(ctx: Context, cmd: TradeCommandName): Promise<TradeArgs | null> {
  const {isLimit} = tradeCommandShape(cmd);

  const text = ctx.message?.text ?? '';
  const firstSpace = text.indexOf(' ');
  const content = firstSpace === -1 ? '' : text.slice(firstSpace + 1).trim();
  const parts = content.length > 0 ? content.split(/\s+/) : [];
  const expected = isLimit ? 3 : 2;

  if (parts.length !== expected) {
    const usage = isLimit
      ? `Usage: /${cmd} <PAIR> <QTY> <PRICE>\nExample: /${cmd} AAPL,USD 100 150`
      : `Usage: /${cmd} <PAIR> <QTY>\nExample: /${cmd} AAPL,USD 100`;
    await ctx.reply(`Invalid format.\n${usage}`);
    return null;
  }

  const [pairStr = '', quantity = '', priceInput = ''] = parts;

  try {
    TradingPair.fromString(pairStr, ',');
  } catch {
    await ctx.reply(`Invalid pair "${pairStr}". Use format: BASE,COUNTER (e.g. AAPL,USD)`);
    return null;
  }

  const quantityCheck = positiveNumber.safeParse(quantity);
  if (!quantityCheck.success) {
    await ctx.reply(`Invalid quantity "${quantity}". Must be a positive number.`);
    return null;
  }

  if (!isLimit) {
    return {cmd, pairStr, quantity: String(quantityCheck.data)};
  }

  const priceCheck = positiveNumber.safeParse(priceInput);
  if (!priceCheck.success) {
    await ctx.reply(`Invalid price "${priceInput}". Must be a positive number.`);
    return null;
  }

  return {cmd, limitPrice: String(priceCheck.data), pairStr, quantity: String(quantityCheck.data)};
}
