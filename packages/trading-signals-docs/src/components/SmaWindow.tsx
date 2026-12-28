'use client';

import {useState} from 'react';
import {SMA} from 'trading-signals';

const closes = [99, 101, 98, 100, 102, 104];
const periods = [2, 3, 5] as const;
type Period = (typeof periods)[number];

export function SmaWindow({initialPeriod = 3}: {initialPeriod?: Period}) {
  const [period, setPeriod] = useState(initialPeriod);
  const sma = new SMA(period);
  sma.updates(closes.slice(0, -1));
  const before = sma.getResult();
  const incoming = closes[closes.length - 1];
  const outgoing = closes[closes.length - period - 1];
  sma.add(incoming);
  const after = sma.getResult();

  return (
    <figure className="not-prose trading-figure tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>SMA period</strong>
        <div className="sma-periods" role="group" aria-label="SMA period">
          {periods.map(value => (
            <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>
              {value}
            </button>
          ))}
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {[before, after].map((average, row) => {
          const end = closes.length - 1 + row;
          const start = end - period;
          const label = row === 0 ? 'Before' : 'After';
          return (
            <div className="mt-4" key={label}>
              <div className="mb-1.5 flex justify-between text-sm">
                <span>
                  {label} adding {incoming}
                </span>
                <strong>
                  SMA({period}) = {average}
                </strong>
              </div>
              <div
                className="sma-prices"
                role="img"
                aria-label={`Closes in the average: ${closes.slice(start, end).join(', ')}`}>
                <span className="sma-window" style={{gridColumn: `${start + 1} / span ${period}`}} />
                {closes.map((price, i) => (
                  <span key={i} style={{gridColumn: i + 1}} data-active={i >= start && i < end}>
                    {i < end ? price : '–'}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <figcaption>
        {outgoing} drops out and {incoming} comes in. The average rises by ({incoming} − {outgoing}) ÷ {period} ={' '}
        {(incoming - outgoing) / period}.
      </figcaption>
    </figure>
  );
}
