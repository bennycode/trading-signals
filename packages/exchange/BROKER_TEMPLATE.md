# Broker / Exchange Integration Template

This is the house style for adding a new broker integration to the package. The Alpaca integration under `src/broker/alpaca/` is the canonical reference; the older sibling projects [`coinbase-pro-node`](https://github.com/bennycode/coinbase-pro-node), [`trading212-api`](https://github.com/bennycode/trading212-api), and [`ig-trading-api`](https://github.com/bennycode/ig-trading-api) follow the same recipe with minor variations.

## Layered architecture

Each layer has one job and exposes the smallest surface needed by the layer above. You can replace any layer without touching the others — that's the property worth protecting.

```
Strategy
  ↓ uses domain types
Broker (neutral interface in Broker.ts)
  ↓ uses mapper
Mapper (wire ↔ neutral types)
  ↓ uses validated data
Schema (zod, parses at the boundary)
  ↓ uses raw response
API class (one method per endpoint)
  ↓ uses configured client
RESTClient / WebSocket manager (auth, retries, reconnect)
  ↓ uses transport
axios / native WebSocket
```

## Outer composition root

Every broker has a thin outer class that owns `rest` + `ws`/`stream`, exposes environment selection, and holds no business logic. Static `URL_DEMO` / `URL_LIVE` (or `SETUP.PRODUCTION` / `SETUP.SANDBOX`) constants on the class.

## REST tier

- `axios.create({baseURL})` once per logical host. Multi-host brokers (e.g. Alpaca's trading vs. market-data) get one instance per host, sharing the same retry config.
- Apply `@retry` to operations that are safe to repeat. With `axios-retry`, restrict the retry condition to idempotent requests even for network failures.
- **Linear backoff:** `retryDelay: retryCount => retryCount * 1_000`. Prefer this over exponential unless the vendor docs require otherwise.
- For reads, retry network errors, HTTP 429 and vendor-specific transient codes. Short-circuit permanent business errors (auth failed, plan-required, PDT violation, shorting forbidden, etc.) so they fail fast.
- **Type predicates over `as` casts** when narrowing `AxiosError`. Pattern: `function hasErrorCode(e: AxiosError): e is AxiosError<{code: number}>`.
- **Auth via request interceptor** (`httpClient.interceptors.request.use(...)`). More flexible than baked-in headers — supports token refresh, signing, clock skew. Auto-recovery (refresh token, re-login) belongs inside `retryCondition`.
- **Expose `defaults` and `interceptors` getters** so callers can layer logging/tracing/extra retries without subclassing.
- **Per-endpoint retry-delay tables must match paginated URLs.** When a vendor's rate limit is per-endpoint (e.g. 1 req / 60s), use `startsWith` / prefix matching against the request URL so cursor-paginated follow-ups (`?cursor=…`) hit the same calibrated wait instead of busy-looping the default delay.
- **The code selects the safe environment.** Paper or sandbox mode is a constructor option (`usePaperTrading`), never an environment flag. Demos hardcode it to `true`, so a populated live API key alone does not fire orders on a real account.

### Order submission reconciliation

- Send a client-generated order id with every placement when the vendor supports it. Keep the same id through confirmation prompts.
- Validate the input first, then use `readOrderResponse` for submissions, confirmations and replacements. On a lost or unreadable response, propagate `AmbiguousOrderError` so the caller can reconcile the order. Reissue a write only when the venue explicitly confirms that it never routed the request.
- Test the real HTTP client with a fake adapter. Drop a response after recording the request and verify that a read retries and a submission is sent once.

## API classes (skip when a quality vendor SDK exists)

- **Skip the `XxxAPI` layer** when the vendor ships a typed, validated SDK and you don't need to override retry/validation. If wrapping it would just be `return sdk.foo(params)` for every method, call the SDK directly from `XxxBroker`.
- **Build the layer** when the SDK is missing/stale/untyped/browser-only, or you need zod parsing as a hard boundary.
- One method per endpoint, named after the operation, with a `@see` JSDoc URL to the vendor docs.
- Methods are thin: parse params → call axios → parse response. No business logic.
- API classes take the shared axios instance in their constructor.
- `static URL` constants (`OrderAPI.URL.ORDERS`) instead of scattered string literals — gives one rename point and lets retry-delay tables key off them safely.

## Schema validation

- **`z.looseObject()`** so vendors adding fields don't break parsing.
- Schemas live in `api/schema/` next to the API class.
- Export a named type alias alongside each schema: `export type Bar = z.infer<typeof BarSchema>`. Consumers import the type, not `z.infer`.
- **No explicit return types** on `Schema.parse()`-returning methods — let inference do the work.
- **Prefix vendor-specific enums and schemas with the broker name** (`AlpacaOrderStatus`, `Trading212OrderStatus`, `AlpacaAssetClass`, …) rather than using bare names. This avoids collisions with the neutral domain types exported from the package root (`OrderSide`, `OrderType`, `OrderStatus`) and signals at the import site that the symbol is a wire-format detail of one broker, not part of the cross-broker abstraction.

## Mapper layer

- A dedicated `XxxBrokerMapper` translates wire format ↔ neutral domain types (`Candle`, `Fill`, `PendingOrder`, etc.).
- The Broker class never reaches into wire-format fields directly.
- Pays off the moment the vendor changes a field or you add a second broker.

### Mapper invariants

- **`size` is unsigned in neutral types; direction lives in `side`.** Wrap signed wire quantities in `Math.abs` so a SELL doesn't surface as a negative size.
- **When the wire format has multiple representations of the same order** (e.g. quantity-strategy vs value-strategy: `quantity` / `filledQuantity` vs `value` / `orderedValue` / `filledValue`), fall back across all sources and derive `side` from whichever signed field is populated. Assuming one representation mis-classifies orders placed via the other path as 0-size.
- **Filter, don't coerce.** If the broker returns order types outside the neutral enum (`STOP`, `STOP_LIMIT` when only MARKET/LIMIT are modelled), drop them. Silently downgrading loses fields like `stopPrice` and lies about the type.
- **Fee asset is the account currency, not `pair.counter`.** Brokers debit FX/duty fees in the account's base currency, which differs from the instrument's quote currency on cross-currency accounts. Pass the account `currencyCode` (from `getAccountInfo`) into the mapper.

## Streaming tier

- **Native `WebSocket`** (Node 22+). No `ws` dependency.
- Wrap the connection in an `EventEmitter` subclass (`XxxStream`).
- Authentication gate: an `#authenticated` flag, with `subscribe()` throwing if called too early instead of silently dropping.
- A separate manager class (`XxxWebSocket`) sits on top of the stream class to handle:
  - Connection lifecycle and reconnect.
  - Singleton-per-credential connections when the broker caps concurrent sockets.
  - Multi-subscriber multiplexing via a per-connection symbol set, full-set resubscribe pattern.
  - Cancellable retries for transient failures, with a curated set of permanent error codes.
- Keep shared connections inside the manager. Each watch owns one release. Close the socket and cancel pending retries when the last watch leaves. Executables own process signals and termination.

## The neutral `Broker` base

- `Broker` covers **brokerage capabilities only** — orders, fills, balances, trading rules, fee rates, order-stream watchers. Market data lives in a separate `MarketDataSource` abstract class.
- **Every broker class takes a mandatory `marketData: MarketDataSource` in its constructor** and delegates the candle methods to it. Extending `VenueBroker` does this for you, watches and `disconnect()` included; the class then implements `submitOrder` instead of `placeOrder`. There is no "optional, throws if missing" path — the contract is honest at the type level. A broker that ships its own data constructs a default source inside its `get…Client` factory; one without any requires the caller to pass one.
- The market-data class is independent: it lives next to its broker but can be instantiated alone and reused as the data source for a different broker, and one instance can feed several.
- Lifecycle of the market-data source is owned by **whoever constructed it**. A broker's `disconnect()` closes the trading-side connections it owns and leaves an injected source alone, so each factory distinguishes a caller-injected source from one it created itself.
- Strategies depend on `Broker`, `MarketDataSource`, or `Broker & MarketDataSource` — never on a concrete broker class.
- Domain types (`Candle`, `Fill`, `PendingOrder`, `Balance`, `TradingRules`, `FeeRate`, `OrderSide`/`OrderType`/`OrderPosition`) are broker-neutral. Resist leaking vendor fields into them.
- `disconnect()` is the single shutdown seam — every async resource the class owns is reachable from one method.
- `getSmallestInterval()` + `CandleBatcher`: when the wire format has a fixed granularity (e.g. 1-minute bars only), expose it honestly and aggregate locally rather than pretending the broker streams what it doesn't.

## Order lifetime and trading hours

Keep an order alive and executable for as long as the venue allows. A strategy's edge is its entry and exit prices; an order that expires at the close, or that can only trade for 6.5 hours a day, throws away chances to get them without the strategy ever knowing.

- **Prefer GTC over DAY.** Default to the longest time-in-force the venue accepts, so an unfilled order survives the close instead of being silently discarded. DAY stays available as an option — it is the right choice for a strategy that re-places its orders every candle, where a resting order from yesterday could fire on a thesis that has since expired — but it is never the default.
- **Prefer the widest session the venue offers**, in this order: 24/7 where it exists (crypto), then 24/5 overnight sessions for equities, then extended hours, then regular hours. Reach for each only as far as the instrument and account actually support it.
- **Probe the constraint, never assume it.** Every time-in-force and session restriction in this package was found by asking the venue, not by reading its pricing page: Each venue's actual answers belong in that broker's own docblocks and README, not here — what is shared is that the answer has to come from the venue. Record the error it returned, because the refusal is the evidence.
- **A wider session is not a free upgrade.** Overnight and extended-hours books are thinner, so the spread is worse and a market order is often refused outright. Enable the wider session, and let the caller decide whether to use it — do not quietly convert a market order into something the venue will accept.
- **An accepted order is not a working one.** A venue may take an order, acknowledge it, and then cancel it unfilled when the session opens, because what it will actually route is settled later than submission — sometimes with no reason attached, and sometimes after a preview priced it without complaint. So confirm a session against a _filled_ order, never against an accepted one, and say which of the two a claim rests on.
- **Say which venue a flag reaches.** "Extended hours" and "overnight" are different books at some brokers. Name the sessions a flag actually covers in its docblock, with the hours, rather than calling it "after hours" and leaving the reader to guess.

## Subscription handles

- `watchX()` returns a UUID `topicId`.
- Use it as both the EventEmitter event name and the unsubscribe handle.
- Caller never sees vendor subscription IDs.
- Track `topicId → metadata` in a `Map` so `unwatchX()` can clean up listeners and remote subscriptions in one place.

## Probe, don't configure

When the broker can already tell us something, don't ask the caller. An asset class that decides which endpoint to call is discoverable by calling one and reading the refusal, which beats a parameter the caller has to get right. Same idea for account currency, tick size and permissions: ask the session.

## Code organization

- **Per-resource folders, not per-layer folders.** `account/`, `order/`, `fill/` each contain the API class + types + tests + `index.ts` barrel. Beats top-level `controllers/`, `types/`, `tests/` splits.
- `index.ts` re-export barrels at every directory level so consumers import from the package root.
- A `README.md` beside the implementation holds everything specific to that broker: how it authenticates, how paper trading is reached, what its market data costs, and the limitations worth knowing before trusting it. The package README stays high-level and links to it.
- Manual smoke runs against real credentials go through `@typedtrader/exchange-cli` (`exchange-cli --broker <id> smoke <ticker>`) rather than per-broker scripts, so one command covers every integration.
- Test exchange logins with the project's own API classes, not raw `curl`/`fetch`.

## Things deliberately absent

These are not in any of the reference implementations and should stay out:

- No DI framework. Plain constructors and module singletons.
- No custom error class hierarchy. Axios errors + vendor codes are enough.
- No abstract "Connection" / "Transport" interfaces. WebSocket is just WebSocket.
- No global state besides connection-manager singletons.
- No big resilience frameworks. Keep retry policies small and focused.

## Checklist for adding a new broker

1. Subclass `Broker`, leave method bodies as `throw new Error('not implemented')`.
2. If no good vendor SDK: build `XxxAPI` with zod schemas + axios-retry, one method per endpoint with `@see` links.
3. Build `XxxBrokerMapper` (wire → neutral types).
4. Wire REST methods first (`getCandles`, `listBalances`, `placeOrder`, …) and write the test file alongside.
5. Add `XxxStream` (native WebSocket) + `XxxWebSocket` manager only when REST is green.
6. Probe the venue for the longest time-in-force and the widest trading session it accepts, and default to them — see [Order lifetime and trading hours](#order-lifetime-and-trading-hours). Record each refusal with the error the venue returned.
7. Register the broker in the factory (`getBrokerClient` or equivalent).
8. Reference the broker everywhere a user could look for it. A broker that only the factory knows about is invisible, and every one of these has been missed at least once:
   - `packages/exchange/README.md` — the broker table and the list of per-broker READMEs.
   - `packages/exchange/src/broker/<broker>/README.md` — its credentials, paper mode, market data, trade-offs and limitations.
   - `README.md` (repository root) — the broker-agnostic execution bullet, the `@typedtrader/exchange` row, and the mermaid diagram.
   - `packages/trading-signals-docs/src/pages/index.mdx` — the prose list of brokers and the mermaid diagram.
   - `packages/trading-signals-docs/src/pages/basics/glossary.mdx` — the broker examples.
   - `packages/exchange-cli` — `BROKERS` in `cliBroker.ts`, `brokerName` in `parseCliArgs.ts`, the `--broker` help text, and the README.
   - `packages/messaging` — `EXCHANGES` in `accountAddWizard.ts` (with credential labels when they are not an API key pair) and the README's Brokers section.
   - `packages/exchange/CLAUDE.md` — the "first-class" list.

   A broker whose credentials, paper mode or market data work differently from the others needs that difference stated in each of those places, not just in the code that enforces it.
