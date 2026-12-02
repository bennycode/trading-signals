import {parseArgs} from 'node:util';
import Big from 'big.js';
import {AlpacaAPI, OrderSide, TradingPair, getBrokerClient} from '@typedtrader/exchange';
import {DEFAULT_MOMENTUM_CONFIG, type MomentumBar} from '../portfolio-momentum/momentumPortfolio.js';
import {type Holding, planRebalance, rankLatest} from '../portfolio-momentum/momentumRebalance.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';

/**
 * Brings a brokerage account to the momentum ranking: ranks the S&P 500, works out the difference
 * from what is held, and places it.
 *
 * Reports the plan and places nothing unless `--execute` is passed, because the failure to avoid is
 * a half-applied rebalance nobody asked for. Paper accounts only unless `--live` is passed too.
 */
const {values} = parseArgs({
  options: {
    execute: {default: false, type: 'boolean'},
    live: {default: false, type: 'boolean'},
    'max-orders': {default: '60', type: 'string'},
    top: {default: `${DEFAULT_MOMENTUM_CONFIG.topN}`, type: 'string'},
  },
});

/**
 * Least fraction of the target the settled cash must cover before any buy is sent. Below it the
 * run would place a portfolio of crumbs, which is worse than placing nothing.
 */
const MIN_BUY_SCALE = 0.9;

const config = {...DEFAULT_MOMENTUM_CONFIG, topN: Number(values.top)};
const prefix = values.live ? 'ALPACA_LIVE' : 'ALPACA_PAPER';
const apiKey = process.env[`${prefix}_API_KEY`];
const apiSecret = process.env[`${prefix}_API_SECRET`];

if (!apiKey || !apiSecret) {
  console.error(`Missing ${prefix}_API_KEY and/or ${prefix}_API_SECRET in the environment.`);
  process.exit(1);
}

const api = new AlpacaAPI({apiKey, apiSecret, usePaperTrading: !values.live});
const broker = getBrokerClient({apiKey, apiSecret, exchangeId: 'Alpaca', isPaper: !values.live});

/** Enough history for the formation window, its skip, and the average range to settle behind it. */
const BARS_NEEDED = config.formationDays + config.skipDays + 80;
const BATCH = 40;

async function fetchDailyBars(symbols: string[]): Promise<Map<string, MomentumBar[]>> {
  const from = new Date(Date.now() - BARS_NEEDED * 1.5 * 86_400_000).toISOString();
  const to = new Date().toISOString();
  const bars = new Map<string, MomentumBar[]>();

  for (let index = 0; index < symbols.length; index += BATCH) {
    const batch = symbols.slice(index, index + BATCH);
    let pageToken: string | undefined;

    do {
      const response = await api.getStockBars({
        adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
        end: to,
        feed: 'iex',
        limit: 10_000,
        ...(pageToken === undefined ? {} : {page_token: pageToken}),
        start: from,
        symbols: batch.join(','),
        timeframe: '1Day',
      });

      for (const [symbol, symbolBars] of Object.entries(response.bars)) {
        const existing = bars.get(symbol) ?? [];
        for (const bar of symbolBars) {
          existing.push({close: bar.c, day: bar.t.slice(0, 10), high: bar.h, low: bar.l, open: bar.o});
        }
        bars.set(symbol, existing);
      }
      pageToken = response.next_page_token ?? undefined;
    } while (pageToken);
  }

  return bars;
}

try {
  console.info(`\nRanking ${SP500_TICKERS.length} names on the ${values.live ? 'LIVE' : 'paper'} account...`);
  const bars = await fetchDailyBars([...SP500_TICKERS]);

  /*
   * The calendar is the union of trading days seen across the universe, since no single name is
   * guaranteed a print every session and a missing day would shift every positional lookup.
   */
  const days = [...new Set([...bars.values()].flatMap(series => series.map(bar => bar.day)))].sort();
  const target = rankLatest(bars, days, config);

  const positions = await api.getPositions();
  const holdings: Holding[] = positions.map(position => ({
    price: new Big(position.current_price ?? position.avg_entry_price),
    size: new Big(position.qty).abs(),
    symbol: position.symbol,
  }));
  const account = await api.getAccount();
  const equity = new Big(account.equity);

  const prices = new Map(
    [...bars.entries()]
      .map(([symbol, series]) => [symbol, series.at(-1)?.close] as const)
      .filter((entry): entry is readonly [string, number] => entry[1] !== undefined)
      .map(([symbol, close]) => [symbol, new Big(close)])
  );

  const plan = planRebalance({config, equity, holdings, prices, target});

  console.info(`\n  as of             ${days.at(-1)}`);
  console.info(`  equity            ${equity.toFixed(2)}`);
  console.info(`  held              ${holdings.length} positions`);
  console.info(`  target            ${target.map(entry => entry.symbol).join(' ')}`);
  console.info(`  per name          ${plan.perName.toFixed(2)}`);

  if (plan.refusal) {
    console.error(`\n  REFUSED: ${plan.refusal}\n`);
    broker.disconnect();
    process.exit(1);
  }

  console.info(`\n  ${plan.orders.length} order(s):`);
  for (const order of plan.orders) {
    const price = prices.get(order.symbol);
    const value = price === undefined ? '?' : order.size.times(price).toFixed(2);
    console.info(
      `    ${order.kind.toUpperCase().padEnd(4)} ${order.symbol.padEnd(6)} ${order.size.toFixed(4).padStart(12)}  ~${value.padStart(10)}  ${order.reason}`
    );
  }

  if (plan.orders.length > Number(values['max-orders'])) {
    console.error(
      `\n  REFUSED: ${plan.orders.length} orders exceeds the ${values['max-orders']} cap. Raise --max-orders deliberately if this is expected.\n`
    );
    broker.disconnect();
    process.exit(1);
  }

  if (!values.execute) {
    console.info('\n  Nothing placed. Pass --execute to send these orders.\n');
    broker.disconnect();
    process.exit(0);
  }

  const sells = plan.orders.filter(order => order.kind === 'sell');
  const buys = plan.orders.filter(order => order.kind === 'buy');
  let placed = 0;

  const send = async (order: (typeof plan.orders)[number], size: Big) => {
    const pair = new TradingPair(order.symbol, 'USD');
    try {
      /* Cancel first: a resting floor holds the shares a sell needs. */
      await broker.cancelOpenOrders(pair);
      const result = await broker.placeMarketOrder(pair, {
        side: order.kind === 'sell' ? OrderSide.SELL : OrderSide.BUY,
        size: size.round(4, Big.roundDown).toFixed(),
        sizeInCounter: false,
      });
      placed++;
      console.info(`    placed ${order.kind} ${order.symbol} ${size.toFixed(4)} as ${result.id}`);
    } catch (error) {
      console.error(`    FAILED ${order.kind} ${order.symbol}: ${error instanceof Error ? error.message : error}`);
    }
  };

  /* Sells first, because their proceeds are what the buys are sized from. */
  for (const order of sells) {
    await send(order, order.size);
  }

  /*
   * Buys are sized from settled cash, not from equity. Equity counts positions that have only just
   * been sold, and sizing against it would spend money the account does not hold yet — which the
   * broker would fund on margin, turning a rebalance into a leveraged one nobody asked for.
   */
  if (buys.length > 0) {
    const afterSells = await api.getAccount();
    const cash = new Big(afterSells.cash);
    const wanted = buys.reduce((sum, order) => {
      const price = prices.get(order.symbol);
      return price === undefined ? sum : sum.plus(order.size.times(price));
    }, new Big(0));

    if (cash.lte(0) || wanted.lte(0)) {
      console.info(`\n  No cash settled yet (${cash.toFixed(2)}), so no buys were sent.`);
      console.info('  Sells on a closed market fill at the next open; run again afterwards.');
    } else {
      const scale = cash.lt(wanted) ? cash.div(wanted) : new Big(1);

      /*
       * Scaling every buy down to a fraction of its target builds twenty dust positions and leaves
       * the portfolio neither where it was nor where it is going. Sells on a closed market have not
       * settled yet, so the run stops here and the next one sizes the buys from real cash.
       */
      if (scale.lt(MIN_BUY_SCALE)) {
        console.info(
          `\n  Cash is ${cash.toFixed(2)} against ${wanted.toFixed(2)} wanted (${scale.times(100).toFixed(1)}%), so no buys were sent.`
        );
        console.info('  The sells are working; run again once they have settled and the buys will size properly.');
      } else {
        if (scale.lt(1)) {
          console.info(
            `\n  Cash covers ${scale.times(100).toFixed(1)}% of the target, so buys are scaled to it rather than bought on margin.`
          );
        }
        for (const order of buys) {
          const size = order.size.times(scale);
          if (size.lte(0)) {
            continue;
          }
          await send(order, size);
        }
      }
    }
  }

  console.info(`\n  ${placed} of ${plan.orders.length} order(s) placed.`);
  console.info('  Floors are not placed here: they need the fills first, so run the stop pass after settlement.\n');
  broker.disconnect();
} catch (error) {
  console.error(`\n  ${error instanceof Error ? error.message : String(error)}\n`);
  broker.disconnect();
  process.exit(1);
}
