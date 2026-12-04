import {describe, expect, it} from 'vitest';
import {inRegularSession} from './momentumRanking.js';

describe('inRegularSession', () => {
  it('opens at 09:30 and closes at 16:00 in New York, whether or not daylight saving is on', () => {
    expect(inRegularSession(Date.parse('2026-12-04T14:29:59Z')), 'Friday 09:29 in winter').toBe(false);
    expect(inRegularSession(Date.parse('2026-12-04T14:30:00Z')), 'Friday 09:30 in winter').toBe(true);
    expect(inRegularSession(Date.parse('2026-12-04T20:59:59Z')), 'Friday 15:59 in winter').toBe(true);
    expect(inRegularSession(Date.parse('2026-12-04T21:00:00Z')), 'Friday 16:00 in winter').toBe(false);
    expect(inRegularSession(Date.parse('2026-07-01T13:30:00Z')), 'Wednesday 09:30 in summer').toBe(true);
    expect(inRegularSession(Date.parse('2026-07-01T20:00:00Z')), 'Wednesday 16:00 in summer').toBe(false);
  });

  it('is closed on weekends', () => {
    expect(inRegularSession(Date.parse('2026-12-05T15:00:00Z')), 'Saturday 10:00').toBe(false);
    expect(inRegularSession(Date.parse('2026-12-06T15:00:00Z')), 'Sunday 10:00').toBe(false);
  });
});
