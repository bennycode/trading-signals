import assert from 'node:assert';
import Big from 'big.js';

export interface BrokerMockSlippageConfig {
  /** Fraction of the fill price lost to slippage: "0.01" is 1%. Applied against market fills only. */
  rate?: Big;
  /** Keep slipped fills inside the candle's traded range (default `true`). */
  clamp?: boolean;
}

export function slippageOf(config: BrokerMockSlippageConfig | undefined) {
  const slippageRate = config?.rate ?? new Big(0);
  assert.ok(
    slippageRate.gte(0) && slippageRate.lt(1),
    `Slippage rate "${slippageRate.toFixed()}" must be within [0, 1)`
  );
  return {clampSlippage: config?.clamp ?? true, slippageRate};
}
