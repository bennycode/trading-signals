import {describe, expect, it} from 'vitest';
import {strategyMessage} from '../../service/strategyMessages.js';
import {pairLabel} from './pairLabel.js';

describe('pairLabel', () => {
  it('names the symbols an account strategy was given', () => {
    expect(pairLabel({config: '{"atrMultiple":2,"symbols":["NET","META"]}', pair: '*'})).toBe('NET, META');
  });

  it('says so when an account strategy picks its own instruments', () => {
    expect(pairLabel({config: '{"dryRun":true}', pair: '*'})).toBe('whole account');
  });

  it('keeps the pair of a strategy that trades one', () => {
    expect(pairLabel({config: '{"symbols":["NET"]}', pair: 'SHOP,USD'})).toBe('SHOP,USD');
  });

  it('labels what a running strategy says', () => {
    const row = {
      accountId: 1,
      config: '{"symbols":["NET"]}',
      createdAt: null,
      id: 1,
      pair: '*',
      state: null,
      strategyName: '@typedtrader/strategy-atr-trail',
    };

    expect(strategyMessage(row, 'NET: stop rests at 348.96.')).toBe(
      '@typedtrader/strategy-atr-trail (NET): NET: stop rests at 348.96.'
    );
  });
});
