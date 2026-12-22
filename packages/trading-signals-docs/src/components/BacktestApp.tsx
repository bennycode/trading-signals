'use client';

import {useState, useCallback, useEffect, useRef} from 'react';
import Big from 'big.js';
import {AlpacaBrokerMock, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import {
  BacktestExecutor,
  BuyOnce,
  BuyBelowSellAbove,
  CoinFlip,
  MultiIndicatorConfluence,
  Scalp,
  MeanReversion,
  SmaCrossover,
  Protected,
  TrailingStop,
  type BacktestResult,
} from 'trading-strategies';
import {DatasetSelector} from './DatasetSelector';
import {StrategyConfigurator} from './StrategyConfigurator';
import {BacktestResults} from './BacktestResults';
import {ProtectionModal} from './ProtectionModal';
import {datasets} from '../utils/datasets';
import type {CandleDataset} from '../utils/types';
import {extractProperties} from '../utils/schemaProperties';
import {
  getStrategyDefinition,
  type StrategyId,
  BuyOnceSchema,
  BuyBelowSellAboveSchema,
  CoinFlipSchema,
  MultiIndicatorConfluenceSchema,
  ScalpSchema,
  MeanReversionSchema,
  SmaCrossoverSchema,
  ProtectedSchema,
  TrailingStopSchema,
} from '../utils/strategySchemas';

function createStrategy(strategyId: StrategyId, config: unknown) {
  switch (strategyId) {
    case 'buy-and-hold':
      return new BuyOnce(BuyOnceSchema.parse(config));
    case 'coin-flip':
      return new CoinFlip(CoinFlipSchema.parse(config));
    case 'buy-once':
      return new BuyOnce(BuyOnceSchema.parse(config));
    case 'buy-below-sell-above':
      return new BuyBelowSellAbove(BuyBelowSellAboveSchema.parse(config));
    case 'multi-indicator-confluence':
      return new MultiIndicatorConfluence(MultiIndicatorConfluenceSchema.parse(config));
    case 'scalp':
      return new Scalp(ScalpSchema.parse(config));
    case 'mean-reversion':
      return new MeanReversion(MeanReversionSchema.parse(config));
    case 'sma-crossover':
      return new SmaCrossover(SmaCrossoverSchema.parse(config));
    case 'protection-only':
      return new Protected(ProtectedSchema.parse(config));
    case 'trailing-stop':
      return new TrailingStop(TrailingStopSchema.parse(config));
  }
}

/** Every setting the protection modal owns, so saving one strips the ones it turned off. */
const PROTECTION_KEYS = [
  'stopLossNominal',
  'stopLossOrder',
  'stopLossPct',
  'stopLossPrice',
  'takeProfitNominal',
  'takeProfitOrder',
  'takeProfitPct',
  'takeProfitPrice',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseInitialAmount(value: string, label: string): Big {
  const trimmed = value.trim();

  if (trimmed === '') {
    return new Big(0);
  }

  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid ${label} amount: "${value}". Please enter a non-negative numeric value.`);
  }

  return new Big(trimmed);
}

function createExchange(candles: Candle[], initialBase: string, initialCounter: string) {
  const base = candles[0]?.base ?? 'BTC';
  const counter = candles[0]?.counter ?? 'USD';
  const balances = new Map([
    [base, {available: parseInitialAmount(initialBase, 'base'), hold: new Big(0)}],
    [counter, {available: parseInitialAmount(initialCounter, 'counter'), hold: new Big(0)}],
  ]);
  return new AlpacaBrokerMock({balances});
}

export function BacktestApp() {
  // Highcharts and the broker mocks touch browser globals, so render only after hydration.
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => {
    setIsMounted(true);
  }, []);

  const [selectedDataset, setSelectedDataset] = useState(datasets[0].id);
  const [selectedStrategy, setSelectedStrategy] = useState<StrategyId>('buy-and-hold');
  const [configJson, setConfigJson] = useState('{}');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [baselineResult, setBaselineResult] = useState<BacktestResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customDataset, setCustomDataset] = useState<CandleDataset | null>(null);
  const [initialBase, setInitialBase] = useState('0');
  const [initialCounter, setInitialCounter] = useState('10000');
  const [protectionModalOpen, setProtectionModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Results are only valid for the inputs they were computed with, so any input change drops them.
  const clearResults = useCallback(() => {
    setResult(null);
    setBaselineResult(null);
  }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
    }
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 2000);
  }, []);

  const currentDataset = selectedDataset === 'custom' ? customDataset : datasets.find(d => d.id === selectedDataset);
  const candles = currentDataset?.candles ?? [];

  /*
   * Recompute defaults only when the strategy changes — deliberately NOT on Market Condition
   * (dataset) changes, so manual config edits survive switching between datasets.
   */
  useEffect(() => {
    const def = getStrategyDefinition(selectedStrategy);
    const defaults = def.getDefaultConfig(candles);
    setConfigJson(JSON.stringify(defaults, null, 2));
  }, [selectedStrategy]);

  // Validate JSON on every change
  useEffect(() => {
    try {
      const parsed: unknown = JSON.parse(configJson);
      const def = getStrategyDefinition(selectedStrategy);
      const parseResult = def.schema.safeParse(parsed);
      if (!parseResult.success) {
        const issues = parseResult.error.issues;
        setValidationError(issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
      } else {
        setValidationError(null);
      }
    } catch {
      setValidationError('Invalid JSON');
    }
  }, [configJson, selectedStrategy]);

  // Strategies that do not offer the settings would silently strip whatever the modal wrote.
  const supportsProtection = extractProperties(getStrategyDefinition(selectedStrategy).schema).some(
    property => property.name === 'stopLossPct'
  );

  const currentProtection: Record<string, unknown> | undefined = (() => {
    try {
      const parsed: unknown = JSON.parse(configJson);
      if (!isRecord(parsed)) {
        return undefined;
      }
      const settings = Object.fromEntries(PROTECTION_KEYS.filter(key => key in parsed).map(key => [key, parsed[key]]));
      return Object.keys(settings).length > 0 ? settings : undefined;
    } catch {
      // invalid JSON — user is mid-edit, treat as no protection
    }
    return undefined;
  })();

  const handleProtectionSave = useCallback(
    (nextProtection: Record<string, unknown> | undefined) => {
      try {
        const parsed: unknown = JSON.parse(configJson);
        const rest = Object.entries(isRecord(parsed) ? parsed : {}).filter(([key]) => !PROTECTION_KEYS.includes(key));
        setConfigJson(JSON.stringify({...Object.fromEntries(rest), ...nextProtection}, null, 2));
        clearResults();
      } catch {
        showToast('Cannot update protection: config JSON is invalid');
      }
    },
    [clearResults, configJson, showToast]
  );

  const copyConfig = useCallback(async () => {
    try {
      // Compact to a single line so it drops cleanly onto a /strategyAdd line in the messenger.
      const compact = JSON.stringify(JSON.parse(configJson));
      await navigator.clipboard.writeText(compact);
      showToast('Strategy config copied to clipboard');
    } catch {
      showToast('Failed to copy config');
    }
  }, [configJson, showToast]);

  const runBacktest = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const parsed: unknown = JSON.parse(configJson);
      const def = getStrategyDefinition(selectedStrategy);
      const parseResult = def.schema.safeParse(parsed);
      if (!parseResult.success) {
        setError('Invalid configuration');
        return;
      }

      const strategy = createStrategy(selectedStrategy, parseResult.data);
      const base = candles[0]?.base ?? 'BTC';
      const counter = candles[0]?.counter ?? 'USD';
      const tradingPair = new TradingPair(base, counter);

      const [backtestResult, baseline] = await Promise.all([
        new BacktestExecutor({
          broker: createExchange(candles, initialBase, initialCounter),
          candles,
          strategy,
          tradingPair,
        }).execute(),
        new BacktestExecutor({
          broker: createExchange(candles, initialBase, initialCounter),
          candles,
          strategy: new BuyOnce(),
          tradingPair,
        }).execute(),
      ]);

      setResult(backtestResult);
      // The run goes on past a failed decision, as live, so the results alone would not show it.
      const [failure] = backtestResult.failures;
      if (failure) {
        setError(
          `${backtestResult.failures.length} decision(s) failed, first at ${failure.openTimeInISO}: ${failure.reason}`
        );
      }
      setBaselineResult(baseline);
      showToast(
        `Backtest complete — ${backtestResult.trades.length} trade${backtestResult.trades.length === 1 ? '' : 's'} simulated`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest failed');
    } finally {
      setRunning(false);
    }
  }, [configJson, selectedStrategy, candles, initialBase, initialCounter, showToast]);

  const handleStrategyChange = (id: StrategyId) => {
    setSelectedStrategy(id);
    clearResults();
  };

  const handleDatasetChange = (id: string) => {
    setSelectedDataset(id);
    clearResults();
  };

  const handleCustomDataset = (candles: Candle[], name: string) => {
    setCustomDataset({candles, description: `Custom upload: ${name} (${candles.length} candles)`, id: 'custom', name});
    setSelectedDataset('custom');
    clearResults();
  };

  if (!isMounted) {
    return <div style={{minHeight: 800}} />;
  }

  return (
    <div className="not-prose flex gap-6 relative max-lg:flex-col">
      {/* Sidebar */}
      <div className="w-64 shrink-0 space-y-4 sticky top-4 self-start">
        <DatasetSelector
          datasets={datasets}
          selectedDataset={selectedDataset}
          onDatasetChange={handleDatasetChange}
          onCustomDataset={handleCustomDataset}
          customDatasetName={customDataset?.name}
        />
        <div className="demo-card">
          <h3 className="text-sm font-semibold demo-heading mb-3">Initial Balance</h3>
          <div className="space-y-2">
            <div>
              <label className="block text-xs demo-muted mb-1">Base ({candles[0]?.base ?? 'Base'})</label>
              <input
                type="text"
                value={initialBase}
                onChange={e => {
                  setInitialBase(e.target.value);
                  clearResults();
                }}
                className="w-full demo-card rounded px-2 py-1.5 text-sm demo-heading focus:outline-none focus:border-purple-500"
              />
            </div>
            <div>
              <label className="block text-xs demo-muted mb-1">Counter ({candles[0]?.counter ?? 'Counter'})</label>
              <input
                type="text"
                value={initialCounter}
                onChange={e => {
                  setInitialCounter(e.target.value);
                  clearResults();
                }}
                className="w-full demo-card rounded px-2 py-1.5 text-sm demo-heading focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>
        </div>
        <StrategyConfigurator
          selectedStrategy={selectedStrategy}
          onStrategyChange={handleStrategyChange}
          configJson={configJson}
          onConfigJsonChange={json => {
            setConfigJson(json);
            clearResults();
          }}
          validationError={validationError}
          candles={candles}
        />
        {supportsProtection && (
          <button
            onClick={() => setProtectionModalOpen(true)}
            className="w-full py-2.5 px-4 rounded-lg text-sm font-medium transition-colors bg-(--demo-accent) hover:opacity-90 text-white cursor-pointer flex items-center justify-center gap-2">
            <span>{currentProtection ? 'Edit Protection' : 'Add Protection'}</span>
            {currentProtection && (
              <span className="text-xs bg-purple-500/15 text-(--demo-accent) px-2 py-0.5 rounded-full">active</span>
            )}
          </button>
        )}
        <button
          onClick={copyConfig}
          disabled={!!validationError}
          className={`w-full py-2.5 px-4 rounded-lg text-sm font-medium transition-colors ${
            validationError
              ? 'bg-slate-500/20 demo-muted cursor-not-allowed'
              : 'bg-(--demo-accent) hover:opacity-90 text-white cursor-pointer'
          }`}>
          Copy Config
        </button>
        <button
          onClick={runBacktest}
          disabled={!!validationError || running}
          className={`w-full py-2.5 px-4 rounded-lg text-sm font-medium transition-colors ${
            validationError || running
              ? 'bg-slate-500/20 demo-muted cursor-not-allowed'
              : 'bg-purple-600 hover:bg-purple-700 text-white cursor-pointer'
          }`}>
          {running ? 'Running...' : 'Run Backtest'}
        </button>
        {error && (
          <div className="bg-red-900/20 border border-red-800/50 rounded-lg p-3">
            <p className="text-red-500 text-xs">{error}</p>
          </div>
        )}
      </div>

      <ProtectionModal
        open={protectionModalOpen}
        initialSettings={currentProtection}
        onSave={handleProtectionSave}
        onClose={() => setProtectionModalOpen(false)}
      />

      {/* Toast notification */}
      {toast && (
        <div className="fixed top-6 right-6 z-50 bg-purple-600 text-white text-sm font-medium px-4 py-3 rounded-lg shadow-lg animate-[fadeIn_0.15s_ease-out]">
          {toast}
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 min-w-0">
        {result ? (
          <BacktestResults result={result} baselineResult={baselineResult} candles={candles} />
        ) : (
          <div className="demo-card p-12 text-center">
            <h2 className="text-xl font-semibold demo-heading mb-3">Compare your strategy with buying and holding</h2>
            <p className="demo-muted max-w-md mx-auto">
              Run a backtest to see where each trade filled and how the account value changed over time.
            </p>
            <div className="mt-6 grid grid-cols-3 gap-4 max-w-lg mx-auto text-left">
              <div className="bg-slate-500/10 rounded-lg p-3">
                <div className="text-(--demo-accent) font-semibold text-sm">1. Dataset</div>
                <div className="demo-muted text-xs mt-1">Choose sample candles or upload your own</div>
              </div>
              <div className="bg-slate-500/10 rounded-lg p-3">
                <div className="text-(--demo-accent) font-semibold text-sm">2. Strategy</div>
                <div className="demo-muted text-xs mt-1">Set the starting balance and trading rules</div>
              </div>
              <div className="bg-slate-500/10 rounded-lg p-3">
                <div className="text-(--demo-accent) font-semibold text-sm">3. Run</div>
                <div className="demo-muted text-xs mt-1">Compare returns, fees, and trades</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
