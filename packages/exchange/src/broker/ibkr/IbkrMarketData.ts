import {randomUUID} from 'node:crypto';
import {ms} from 'ms';
import type {Candle, CandleImportRequest} from '../Broker.js';
import {MarketDataSource} from '../MarketDataSource.js';
import {MAX_SESSION_MS, closesOnItsOpeningDate, isSessionBarForming} from '../sessionBar.js';
import type {TradingPair} from '../TradingPair.js';
import {IbkrAPI} from './api/IbkrAPI.js';
import {createIbkrCandlePoll} from './createIbkrCandlePoll.js';
import {readIbkrBars, requireBars, withinWindow, type IbkrBarWindow} from './ibkrBars.js';
import {BAR_SIZES, toBarSize, toPeriod, toStartTime} from './ibkrHistoryWindow.js';
import {IbkrConidResolver} from './IbkrConidResolver.js';
import {PollTimers} from './PollTimers.js';

/**
 * Candles from IBKR's own history endpoint, so a strategy needs no second data provider.
 *
 * The endpoint answers from the gateway's logged-in session and needed no market-data
 * subscription for US equities when this was checked against a live account. Without one the bars
 * are real but roughly 15 minutes old, which nothing in the response announces — so a caller that
 * needs a current price must buy the subscription rather than poll harder.
 *
 * Streaming goes through polling rather than IBKR's WebSocket, which needs its own session
 * handshake and re-subscription on every reconnect; a candle feed gains nothing from it, since a
 * bar is only interesting once closed.
 *
 * @see https://www.interactivebrokers.com/docs/web-api/api-reference/trading/market-data
 */
export class IbkrMarketData extends MarketDataSource {
  static readonly BAR_SIZES = BAR_SIZES;

  /** A poll any tighter than this would hammer the gateway without producing a new closed bar. */
  static readonly MIN_POLL_INTERVAL_MS = ms('15s');

  /**
   * The slowest a watcher polls, whatever the bar size. Polling once per interval would mean a
   * daily bar is noticed up to a day after it closed, which is useless to a strategy waiting on
   * it; the gateway is a local process, so a minute between requests costs nothing.
   */
  static readonly MAX_POLL_INTERVAL_MS = ms('1m');

  readonly #api: IbkrAPI;
  readonly #conids: IbkrConidResolver;
  readonly #polls = new PollTimers();

  constructor(options?: {api?: IbkrAPI; conids?: IbkrConidResolver; gatewayUrl?: string | undefined}) {
    super();
    this.#api = options?.api ?? new IbkrAPI({gatewayUrl: options?.gatewayUrl});
    this.#conids = options?.conids ?? new IbkrConidResolver(this.#api);
  }

  static readonly toBarSize = toBarSize;

  static readonly toPeriod = toPeriod;

  static readonly toStartTime = toStartTime;

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    const fromInMillis = new Date(request.startTimeFirstCandle).getTime();
    const toInMillis = new Date(request.startTimeLastCandle).getTime();

    /*
     * The anchor is pushed one interval past the window because IBKR drops any bar whose
     * `open + barLength` falls after `startTime`. A daily bar is stamped at the session open
     * (14:30 UTC for US equities), so an anchor of "now" hides the session that closed yesterday
     * evening. Bars beyond the caller's window are trimmed below.
     */
    const anchorInMillis = toInMillis + request.intervalInMillis;

    const bars = await this.#getBars(pair, request.intervalInMillis, {
      period: IbkrMarketData.toPeriod(anchorInMillis - fromInMillis),
      startTime: new Date(anchorInMillis),
    });

    /*
     * IBKR serves whole sessions, so a window that starts mid-session comes back with bars on
     * either side of it. The caller asked for a closed range of opening times.
     */
    return withinWindow(bars, fromInMillis, toInMillis);
  }

  /** @see {@link MAX_SESSION_MS} */
  static readonly MAX_SESSION_MS = MAX_SESSION_MS;

  /** IBKR stamps a daily bar with the session open. @see {@link isSessionBarForming} */
  static isForming(candle: Candle, intervalInMillis: number, nowInMillis: number): boolean {
    return isSessionBarForming(candle, intervalInMillis, nowInMillis);
  }

  /** @see {@link closesOnItsOpeningDate} */
  static closesOnItsOpeningDate(openInMillis: number): boolean {
    return closesOnItsOpeningDate(openInMillis);
  }

  /**
   * Overridden to ask IBKR for the newest bars outright. The inherited implementation walks
   * backwards in widening windows because it can only request time ranges, which costs several
   * round trips and stitches the result together; IBKR's `period` already means "this much
   * history, newest first".
   */
  override async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    if (count <= 0) {
      return [];
    }

    /*
     * Three times the span asked for, because `period` is wall-clock while `count` is in bars:
     * nights, weekends and holidays mean a window of `count` intervals holds far fewer bars.
     */
    const bars = await this.#getBars(pair, intervalInMillis, {
      period: IbkrMarketData.toPeriod(intervalInMillis * count * 3),
    });

    const now = Date.now();
    return bars.filter(candle => !IbkrMarketData.isForming(candle, intervalInMillis, now)).slice(-count);
  }

  protected override async getNewestCandles(pair: TradingPair, intervalInMillis: number): Promise<Candle[]> {
    /*
     * Three intervals of span, so the request still spans a closed bar and the one forming across
     * a weekend or a holiday, when the newest bar can be days old.
     */
    const bars = await this.#getBars(pair, intervalInMillis, {
      period: IbkrMarketData.toPeriod(intervalInMillis * 3),
    });

    return requireBars(bars, pair, intervalInMillis);
  }

  /** @see {@link IbkrMarketData.isForming} */
  protected override isForming(candle: Candle, intervalInMillis: number, nowInMillis: number): boolean {
    return IbkrMarketData.isForming(candle, intervalInMillis, nowInMillis);
  }

  /**
   * Polls for closed bars and emits each one once, in order.
   *
   * Only bars opening at or after `openTimeInISO` are emitted, and the bar still forming is held
   * back until it closes, so a listener sees the same candles a backtest would.
   */
  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string): Promise<string> {
    const topicId = randomUUID();
    const poll = createIbkrCandlePoll({
      emit: candle => this.emit(topicId, candle),
      fromInMillis: new Date(openTimeInISO).getTime(),
      intervalInMillis,
      read: () => this.#getBars(pair, intervalInMillis, {period: IbkrMarketData.toPeriod(intervalInMillis * 2)}),
    });

    const pollIntervalMs = Math.min(
      IbkrMarketData.MAX_POLL_INTERVAL_MS,
      Math.max(IbkrMarketData.MIN_POLL_INTERVAL_MS, intervalInMillis)
    );

    this.#polls.start(topicId, poll, pollIntervalMs);

    return topicId;
  }

  unwatchCandles(topicId: string): void {
    this.#polls.stop(topicId);
    this.removeAllListeners(topicId);
  }

  disconnect(): void {
    this.#polls.stopAll();
    this.removeAllListeners();
  }

  #getBars(pair: TradingPair, intervalInMillis: number, window: IbkrBarWindow): Promise<Candle[]> {
    return readIbkrBars(this.#api, this.#conids, pair, intervalInMillis, window);
  }
}
