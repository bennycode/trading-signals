import {describe, expect, it} from 'vitest';
import {planTrail} from './cliTrail.js';

/** Ford's own numbers from the position this trail was built for: a $12.34 fill with a ~$0.37 range. */
const FORD = {
  atr: 0.37,
  atrMultiple: '3',
  increment: '0.01',
  stopLimitAtrMultiple: '0.5',
};

describe('planTrail', () => {
  it('moves the stop up by what the high moved up', () => {
    const move = planTrail({...FORD, latestHigh: '13.34', price: '13.3', restingStopPrice: '11.23'});

    expect(move?.stopPrice, 'a high one dollar above the old anchor lifts the stop by one dollar').toBe('12.23');
  });

  it('leaves the stop where it is when the high did not beat the one it was placed from', () => {
    const move = planTrail({...FORD, latestHigh: '12.34', price: '12.3', restingStopPrice: '11.23'});

    expect(move, 'a position that gave back its gains keeps the stop it already had').toBeNull();
  });

  /*
   * The whole point of a ratchet is that it is one-directional, so this is the case that would cost
   * money if the arithmetic ever started taking the newest high at face value.
   */
  it('never moves the stop down, however far the price fell from the peak', () => {
    const move = planTrail({...FORD, latestHigh: '10.5', price: '10.4', restingStopPrice: '11.23'});

    expect(move, 'a lower high would mean a lower stop, which a trail must refuse').toBeNull();
  });

  it('refuses a stop the market has already fallen through', () => {
    const move = planTrail({...FORD, latestHigh: '14', price: '12.5', restingStopPrice: '11.23'});

    expect(move, 'a stop at 12.89 against a market of 12.50 would sell the position on placement').toBeNull();
  });

  it('puts the limit under the trigger, so ordinary slippage still fills', () => {
    const move = planTrail({...FORD, latestHigh: '13.34', price: '13.3', restingStopPrice: '11.23'});

    expect(move?.limitPrice, 'half a range below a stop of 12.23').toBe('12.04');
  });

  it('rounds the stop down to the tick, so the tick cannot tighten the gap to the market', () => {
    const move = planTrail({...FORD, atr: 0.333, latestHigh: '13.34', price: '13.3', restingStopPrice: '11.23'});

    expect(move?.stopPrice, '13.34 - 0.999 is 12.341, which rounds down rather than up').toBe('12.34');
  });

  it('re-places at an unchanged trigger when only the limit is out of spec', () => {
    const move = planTrail({
      ...FORD,
      latestHigh: '12.34',
      price: '12.3',
      restingLimitPrice: '11.05',
      restingStopPrice: '11.23',
      stopLimitAtrMultiple: '2',
    });

    expect(move?.stopPrice, 'a limit correction must not disturb a trigger the trail has earned').toBe('11.23');
    expect(move?.limitPrice, 'two ranges of 0.37 below 11.23 is 10.49').toBe('10.49');
    expect(move?.anchor, 'it was measured from the resting trigger, not from a new high').toBe('resting stop');
  });

  it('reports no move when the limit already sits at the configured distance', () => {
    const move = planTrail({
      ...FORD,
      latestHigh: '12.34',
      price: '12.3',
      restingLimitPrice: '11.04',
      restingStopPrice: '11.23',
    });

    expect(move, 'a stop already at spec must not be cancelled and re-placed for nothing').toBeNull();
  });

  it('leaves a plain stop alone rather than converting it on a run with nothing else to do', () => {
    const move = planTrail({...FORD, latestHigh: '12.34', price: '12.3', restingStopPrice: '11.23'});

    expect(move, 'whether a stop fills at all is too large a change to make as a side effect').toBeNull();
  });

  it('refuses to re-place a stop the market has already reached', () => {
    const move = planTrail({
      ...FORD,
      latestHigh: '12.34',
      price: '11.2',
      restingLimitPrice: '11.05',
      restingStopPrice: '11.23',
      stopLimitAtrMultiple: '2',
    });

    expect(move, 're-placing a stop at or above the market would fire it at once').toBeNull();
  });

  it('puts the limit on the trigger itself at a zero multiple', () => {
    const move = planTrail({
      ...FORD,
      latestHigh: '12.34',
      price: '12.3',
      restingLimitPrice: '11.05',
      restingStopPrice: '11.23',
      stopLimitAtrMultiple: '0',
    });

    expect(move?.limitPrice, 'a zero distance refuses every fill below the trigger').toBe('11.23');
    expect(move?.stopPrice, 'a zero limit distance must not disturb the trigger').toBe('11.23');
  });
});
