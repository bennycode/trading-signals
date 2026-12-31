import {describe, expect, it} from 'vitest';
import {TradingPair} from '../TradingPair.js';
import {Trading212Symbols} from './Trading212Symbols.js';

const listing = (ticker: string, shortName: string, currencyCode: string) => ({
  addedOn: '2018-07-12T07:10:11.000+03:00',
  currencyCode,
  name: shortName,
  shortName,
  ticker,
  type: 'STOCK' as const,
});

/** Names as Trading212 lists them, each the trap it stands for. */
const symbols = new Trading212Symbols([
  // Listed as Facebook, so the ticker still says FB.
  listing('FB_US_EQ', 'META', 'USD'),
  listing('BRK_B_US_EQ', 'BRK.B', 'USD'),
  // A London ETF quoted in dollars under the same symbol as the New York stock, listed first.
  listing('CYBRl_EQ', 'CYBR', 'USD'),
  listing('CYBR_US_EQ', 'CYBR', 'USD'),
  // One company, two venues, two currencies.
  listing('SHOP_US_EQ', 'SHOP', 'USD'),
  listing('SHOP_CA_EQ', 'SHOP', 'CAD'),
]);

describe('Trading212Symbols', () => {
  it('finds a renamed company by the symbol it trades under today', () => {
    expect(symbols.tickerOf(new TradingPair('META', 'USD'))).toBe('FB_US_EQ');
    expect(symbols.symbolOf('FB_US_EQ')).toBe('META');
  });

  it('keeps the dot of a class share', () => {
    expect(symbols.tickerOf(new TradingPair('BRK.B', 'USD'))).toBe('BRK_B_US_EQ');
  });

  it('gives a symbol two listings share to the US one, and the other keeps its ticker as its name', () => {
    expect(symbols.tickerOf(new TradingPair('CYBR', 'USD'))).toBe('CYBR_US_EQ');
    expect(symbols.symbolOf('CYBRl_EQ'), 'named CYBR it would be traded as the US stock').toBe('CYBRl_EQ');
    expect(symbols.tickerOf(new TradingPair('CYBRl_EQ', 'USD'))).toBe('CYBRl_EQ');
  });

  it('tells listings in different currencies apart by the currency', () => {
    expect(symbols.tickerOf(new TradingPair('SHOP', 'CAD'))).toBe('SHOP_CA_EQ');
    expect(symbols.tickerOf(new TradingPair('SHOP', 'USD'))).toBe('SHOP_US_EQ');
  });

  it('gives each listing its own name, so two positions are never reported as one', () => {
    expect(symbols.symbolOf('SHOP_US_EQ')).toBe('SHOP');
    expect(symbols.symbolOf('SHOP_CA_EQ'), 'Toronto would otherwise be reported as SHOP too').toBe('SHOP_CA_EQ');
    expect(symbols.pairOf(new TradingPair('SHOP', 'CAD')).asString('/')).toBe('SHOP_CA_EQ/CAD');
  });

  it('asks market data for a US listing by its symbol, and for any other by its ticker', () => {
    expect(symbols.marketPairOf(new TradingPair('FB_US_EQ', 'USD')).asString('/')).toBe('META/USD');
    expect(symbols.marketPairOf(new TradingPair('SHOP', 'CAD')).asString('/'), 'not the US prices').toBe(
      'SHOP_CA_EQ/CAD'
    );
    expect(symbols.marketPairOf(new TradingPair('CYBRl_EQ', 'USD')).asString('/'), 'not the US prices').toBe(
      'CYBRl_EQ/USD'
    );
  });

  it('asks market data for a listing only abroad by its ticker, since its symbol may be a US company', () => {
    const london = new Trading212Symbols([listing('RRl_EQ', 'RR', 'GBX')]);
    expect(london.symbolOf('RRl_EQ'), 'it is the only listing, so the symbol names it').toBe('RR');
    expect(london.marketPairOf(new TradingPair('RR', 'GBX')).asString('/'), 'RR in New York is another company').toBe(
      'RRl_EQ/GBX'
    );
  });

  it('asks market data for a Xetra listing by its current symbol and its exchange', () => {
    const xetra = new Trading212Symbols([listing('EUNLd_EQ', 'EUNL', 'EUR'), listing('DPWd_EQ', 'DHL', 'EUR')]);
    expect(xetra.marketPairOf(new TradingPair('EUNL', 'EUR')).asString('/')).toBe('EUNL.XETRA/EUR');
    expect(xetra.marketPairOf(new TradingPair('DHL', 'EUR')).asString('/'), 'renamed, its ticker was not').toBe(
      'DHL.XETRA/EUR'
    );
    expect(xetra.marketPairOf(new TradingPair('EUNLd_EQ', 'USD')).asString('/'), 'not quoted in dollars').toBe(
      'EUNLd_EQ/USD'
    );
  });

  it('leaves a ticker in another currency than its own as it is, so it is refused rather than traded', () => {
    expect(symbols.pairOf(new TradingPair('FB_US_EQ', 'EUR')).asString('/')).toBe('FB_US_EQ/EUR');
    expect(
      symbols.pairOf(new TradingPair('SHOP_US_EQ', 'CAD')).asString('/'),
      'SHOP/CAD would name Toronto, which nobody asked for'
    ).toBe('SHOP_US_EQ/CAD');
  });

  it('names none of several listings abroad that share a symbol and a currency, so each goes by its ticker', () => {
    const twice = new Trading212Symbols([listing('ABCa_EQ', 'ABC', 'EUR'), listing('ABCd_EQ', 'ABC', 'EUR')]);
    expect(twice.symbolOf('ABCa_EQ')).toBe('ABCa_EQ');
    expect(twice.symbolOf('ABCd_EQ')).toBe('ABCd_EQ');
    expect(() => twice.marketPairOf(new TradingPair('ABC', 'EUR')), 'which one is not guessed').toThrow(
      'Trading212 ticker'
    );
    expect(twice.tickerOf(new TradingPair('ABCd_EQ', 'EUR'))).toBe('ABCd_EQ');
  });

  it('asks market data for a US listing by its symbol even where that is a currency', () => {
    const withCash = new Trading212Symbols([listing('USD_US_EQ', 'USD', 'USD')]);
    expect(withCash.marketPairOf(new TradingPair('USD_US_EQ', 'USD')).asString('/')).toBe('USD/USD');
  });

  it('names an instrument by its ticker where its symbol is a currency, so it is not read as cash', () => {
    const withCash = new Trading212Symbols([listing('USD_US_EQ', 'USD', 'USD'), listing('SAPd_EQ', 'SAP', 'EUR')]);
    expect(withCash.symbolOf('USD_US_EQ')).toBe('USD_US_EQ');
    expect(withCash.tickerOf(new TradingPair('USD', 'USD')), 'still found by its symbol').toBe('USD_US_EQ');
  });

  it('asks market data for a US ticker the list names no symbol for without its suffix', () => {
    expect(symbols.marketPairOf(new TradingPair('GONE_B_US_EQ', 'USD')).asString('/')).toBe('GONE.B/USD');
    const unnamed = new Trading212Symbols([{...listing('AAPL_US_EQ', 'AAPL', 'USD'), shortName: undefined}]);
    expect(unnamed.marketPairOf(new TradingPair('AAPL_US_EQ', 'USD')).asString('/')).toBe('AAPL/USD');
  });

  it('still takes a pair named by its Trading212 ticker, as pairs were named before', () => {
    expect(symbols.pairOf(new TradingPair('FB_US_EQ', 'USD')).asString('/')).toBe('META/USD');
  });

  it('leaves a name it does not know as it is', () => {
    expect(symbols.tickerOf(new TradingPair('NOPE', 'USD'))).toBe('NOPE');
    expect(symbols.symbolOf('NOPE_US_EQ')).toBe('NOPE_US_EQ');
  });
});
