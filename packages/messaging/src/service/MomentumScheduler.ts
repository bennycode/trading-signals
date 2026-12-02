import Big from 'big.js';
import {AlpacaAPI, OrderSide, TradingPair, getBrokerClient} from '@typedtrader/exchange';
import {
  DEFAULT_MOMENTUM_CONFIG,
  fetchMomentumBars,
  type Holding,
  planRebalance,
  rankLatest,
  SP500_TICKERS,
} from 'trading-strategies';
import {MomentumPortfolio, type MomentumPortfolioAttributes} from '../database/models/MomentumPortfolio.js';
import {logger} from '../logger.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';
import type {PlatformDispatcher} from './PlatformDispatcher.js';

/**
 * Keeps a momentum portfolio aligned with the S&P 500's momentum ranking.
 *
 * Ticks hourly rather than firing once a month on a timer. The ranking only moves when the formation
 * window rolls over, so a tick that finds the window already traded does nothing, and one that finds
 * it untraded rebalances — which makes the schedule idempotent, and makes a month missed while the
 * process was down get picked up by the next tick instead of being skipped until the following one.
 */
const TICK_MS = 60 * 60 * 1000;

/** Least fraction of the target the settled cash must cover before any buy is sent. */
const MIN_BUY_SCALE = 0.9;

/** The formation window a moment belongs to, which is what `lastWindow` records. */
export function windowKey(atMillis: number): string {
  return new Date(atMillis).toISOString().slice(0, 7);
}

export class MomentumScheduler {
  readonly #dispatcher: PlatformDispatcher;
  #timer?: ReturnType<typeof setTimeout> | undefined;
  #running = false;

  constructor(dispatcher: PlatformDispatcher) {
    this.#dispatcher = dispatcher;
  }

  start(): void {
    const tick = async () => {
      try {
        await this.runDuePortfolios();
      } catch (error) {
        logger.error({err: error}, 'Momentum scheduler tick failed');
      }
      this.#timer = setTimeout(tick, TICK_MS);
    };
    /* First tick on the next interval, so a redeploy loop cannot trade on every restart. */
    this.#timer = setTimeout(tick, TICK_MS);
    logger.info({tickMs: TICK_MS}, 'Momentum scheduler started');
  }

  stop(): void {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  /** Rebalances every enabled portfolio whose window has not been traded yet. */
  async runDuePortfolios(atMillis = Date.now()): Promise<void> {
    /*
     * One rebalance at a time. A tick that overlaps the previous one would read positions the
     * previous one has already decided to change and place the same orders twice.
     */
    if (this.#running) {
      logger.info('Momentum rebalance already in progress, skipping this tick');
      return;
    }

    const window = windowKey(atMillis);
    const due = MomentumPortfolio.findAllEnabled().filter(row => row.lastWindow !== window);
    if (due.length === 0) {
      return;
    }

    this.#running = true;
    try {
      for (const row of due) {
        try {
          await this.#rebalance(row, window, atMillis);
        } catch (error) {
          logger.error({err: error, portfolioId: row.id}, 'Momentum rebalance failed');
          await this.#dispatcher.sendToUser(
            row.userId,
            `Momentum rebalance failed: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    } finally {
      this.#running = false;
    }
  }

  async #rebalance(row: MomentumPortfolioAttributes, window: string, atMillis: number): Promise<void> {
    const account = getAccountOrError(row.userId, row.accountId);
    const api = new AlpacaAPI({
      apiKey: account.apiKey,
      apiSecret: account.apiSecret,
      usePaperTrading: account.isPaper,
    });
    const broker = getBrokerClient({
      apiKey: account.apiKey,
      apiSecret: account.apiSecret,
      exchangeId: 'Alpaca',
      isPaper: account.isPaper,
    });

    try {
      const config = {
        ...DEFAULT_MOMENTUM_CONFIG,
        exit: {atrMultiple: Number(row.atrMultiple), kind: 'atrFloor' as const, reArm: true},
        topN: row.topN,
      };

      const {bySymbol, days} = await fetchMomentumBars(api, SP500_TICKERS, config);
      const target = rankLatest(bySymbol, days, config);
      const prices = new Map(
        [...bySymbol.entries()]
          .map(([symbol, series]) => [symbol, series.at(-1)?.close] as const)
          .filter((entry): entry is readonly [string, number] => entry[1] !== undefined)
          .map(([symbol, close]) => [symbol, new Big(close)])
      );

      const positions = await api.getPositions();
      const holdings: Holding[] = positions.map(position => ({
        price: new Big(position.current_price ?? position.avg_entry_price),
        size: new Big(position.qty).abs(),
        symbol: position.symbol,
      }));
      const equity = new Big((await api.getAccount()).equity);
      const plan = planRebalance({config, equity, holdings, prices, target});

      if (plan.refusal) {
        await this.#dispatcher.sendToUser(row.userId, `Momentum rebalance refused: ${plan.refusal}`);
        return;
      }
      if (plan.orders.length > row.maxOrders) {
        await this.#dispatcher.sendToUser(
          row.userId,
          `Momentum rebalance refused: ${plan.orders.length} orders exceeds the cap of ${row.maxOrders}.`
        );
        return;
      }

      const placed = await this.#place(broker, api, plan, prices);

      /*
       * Marked only once the orders are out. A crash before this leaves the window untraded, so the
       * next tick plans again from whatever actually filled rather than assuming the month is done.
       */
      MomentumPortfolio.markWindowTraded(row.id, window, atMillis);

      await this.#dispatcher.sendToUser(
        row.userId,
        [
          `**Momentum rebalance ${window}**${account.isPaper ? ' (paper)' : ''}`,
          '',
          `Equity ${equity.toFixed(2)}, ${plan.target.length} names, ${plan.perName.toFixed(2)} each.`,
          ...placed.lines,
          '',
          `${placed.count} of ${plan.orders.length} order(s) placed.`,
        ].join('\n')
      );
    } finally {
      broker.disconnect();
    }
  }

  /** Sells first, then buys sized from the cash those sells actually realised. */
  async #place(
    broker: ReturnType<typeof getBrokerClient>,
    api: AlpacaAPI,
    plan: ReturnType<typeof planRebalance>,
    prices: Map<string, Big>
  ): Promise<{count: number; lines: string[]}> {
    const lines: string[] = [];
    let count = 0;

    const send = async (symbol: string, side: OrderSide, size: Big) => {
      const pair = new TradingPair(symbol, 'USD');
      try {
        /* Cancel first: a resting floor holds the shares a sell needs. */
        await broker.cancelOpenOrders(pair);
        await broker.placeMarketOrder(pair, {
          side,
          size: size.round(4, Big.roundDown).toFixed(),
          sizeInCounter: false,
        });
        count++;
        lines.push(`${side === OrderSide.SELL ? 'SELL' : 'BUY '} ${symbol} ${size.round(4, Big.roundDown).toFixed()}`);
      } catch (error) {
        lines.push(`FAILED ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    for (const order of plan.orders.filter(entry => entry.kind === 'sell')) {
      await send(order.symbol, OrderSide.SELL, order.size);
    }

    const buys = plan.orders.filter(order => order.kind === 'buy');
    if (buys.length === 0) {
      return {count, lines};
    }

    /*
     * Buys are sized from settled cash, never from equity: equity counts positions just sold, and
     * spending it would have the broker fund the difference on margin.
     */
    const cash = new Big((await api.getAccount()).cash);
    const wanted = buys.reduce((sum, order) => {
      const price = prices.get(order.symbol);
      return price === undefined ? sum : sum.plus(order.size.times(price));
    }, new Big(0));
    const scale = wanted.lte(0) || cash.gte(wanted) ? new Big(1) : cash.div(wanted);

    if (scale.lt(MIN_BUY_SCALE)) {
      /* Scaling to a fraction would build a portfolio of crumbs; the next tick sizes from real cash. */
      lines.push(
        `No buys: cash ${cash.toFixed(2)} covers ${scale.times(100).toFixed(1)}% of the target. Sells are working.`
      );
      return {count, lines};
    }

    for (const order of buys) {
      await send(order.symbol, OrderSide.BUY, order.size.times(scale));
    }
    return {count, lines};
  }
}
