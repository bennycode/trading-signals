'use client';

import {Chart, type ChartOptions} from '@highcharts/react';
import 'highcharts/es-modules/masters/modules/stock.src.js';
import {useState} from 'react';

// Illustrative hourly prices. The closes follow the series on Getting Started.
const hours = [
  {close: 99, high: 102, low: 98, open: 100, time: '10:00', volume: 240},
  {close: 101, high: 102, low: 98, open: 99, time: '11:00', volume: 480},
  {close: 98, high: 103, low: 97, open: 101, time: '12:00', volume: 360},
  {close: 100, high: 101, low: 97, open: 98, time: '13:00', volume: 180},
  {close: 102, high: 103, low: 99, open: 100, time: '14:00', volume: 300},
  {close: 104, high: 105, low: 101, open: 102, time: '15:00', volume: 210},
];

const green = 'var(--rising-candle)';
const red = 'var(--falling-candle)';

export function CandleAnatomy() {
  const [selected, setSelected] = useState(0);
  const {time, open, high, low, close, volume} = hours[selected];
  const rising = close > open;
  const levels = new Map([
    [high, 'High'],
    [open, 'Open'],
    [close, 'Close'],
    [low, 'Low'],
  ]);

  const options: ChartOptions = {
    accessibility: {enabled: false},
    chart: {
      alignTicks: false,
      animation: false,
      backgroundColor: 'transparent',
      height: 350,
      spacing: [0, 0, 0, 0],
      style: {fontFamily: 'inherit'},
    },
    credits: {enabled: false},
    legend: {enabled: false},
    plotOptions: {
      series: {
        animation: false,
        cursor: 'pointer',
        point: {
          events: {
            click() {
              setSelected(this.index);
            },
          },
        },
        states: {hover: {enabled: false}, inactive: {opacity: 1}},
      },
    },
    responsive: {
      rules: [{chartOptions: {xAxis: {labels: {step: 2}}}, condition: {maxWidth: 310}}],
    },
    series: [
      {
        color: red,
        data: hours.map(({open, high, low, close}, x) => ({close, high, low, open, x})),
        lineColor: red,
        lineWidth: 2,
        maxPointWidth: 42,
        name: 'AMD',
        type: 'candlestick',
        upColor: green,
        upLineColor: green,
      },
      {
        borderRadius: 2,
        borderWidth: 0,
        data: hours.map(bar => ({color: bar.close > bar.open ? green : red, y: bar.volume})),
        dataLabels: {enabled: true, style: {fontSize: '12px', textOutline: 'none'}},
        maxPointWidth: 42,
        name: 'Volume',
        opacity: 0.75,
        type: 'column',
        yAxis: 1,
      },
    ],
    title: {text: ''},
    tooltip: {enabled: false},
    xAxis: {
      categories: hours.map(bar => bar.time),
      labels: {autoRotation: [], step: 1, style: {fontSize: '11px'}},
      lineColor: 'var(--figure-line)',
      plotBands: [{color: 'var(--hour-highlight)', from: selected - 0.5, to: selected + 0.5}],
      tickWidth: 0,
    },
    yAxis: [
      {
        endOnTick: false,
        gridLineColor: 'var(--figure-line)',
        gridLineDashStyle: 'Dash',
        height: '68%',
        labels: {
          formatter() {
            return `${levels.get(Number(this.value))}  $${this.value}`;
          },
          style: {fontSize: '12px'},
          x: -8,
        },
        max: 106,
        min: 96,
        startOnTick: false,
        tickPositions: [...levels.keys()].sort((a, b) => a - b),
        title: {text: ''},
      },
      {
        endOnTick: false,
        gridLineWidth: 0,
        height: '26%',
        labels: {enabled: false},
        max: 640,
        min: 0,
        offset: 0,
        title: {reserveSpace: false, rotation: 0, style: {fontSize: '12px'}, text: 'Volume', x: -34},
        top: '74%',
      },
    ],
  };

  return (
    <figure
      className="not-prose trading-figure candle-chart tabular-nums"
      aria-label="Hourly AMD candles and trading volume">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <strong>AMD · 1h</strong>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous hour"
            disabled={selected === 0}
            onClick={() => setSelected(selected - 1)}>
            ←
          </button>
          <span aria-live="polite">
            {time}–{hours[selected + 1]?.time ?? '16:00'}
          </span>
          <button
            type="button"
            aria-label="Next hour"
            disabled={selected === hours.length - 1}
            onClick={() => setSelected(selected + 1)}>
            →
          </button>
        </div>
      </div>
      <Chart containerProps={{'aria-hidden': true, className: 'min-h-[350px]'}} options={options} />
      <figcaption aria-live="polite" aria-atomic="true">
        <strong style={{color: rising ? green : red}}>{rising ? 'Green' : 'Red'} candle.</strong> AMD opened at ${open}{' '}
        and closed at ${close}, ${Math.abs(close - open)} {rising ? 'higher' : 'lower'}. The high was ${high} and the
        low was ${low}. <strong>{volume} shares</strong> traded during this hour.
      </figcaption>
    </figure>
  );
}

export function CandleIntervals() {
  return (
    <figure className="not-prose trading-figure">
      <div className="flex justify-between text-sm tabular-nums">
        {['10:00', '10:05', '10:10', '10:15'].map(time => (
          <span key={time}>{time}</span>
        ))}
      </div>
      <div className="mx-4 mt-2 grid grid-cols-3 gap-2 text-center text-sm font-semibold">
        {[1, 2, 3].map(group => (
          <div key={group}>
            <div className="mb-2 grid grid-cols-5 gap-0.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map(minute => (
                <span key={minute} className="h-8 rounded-xs bg-(--figure-accent) opacity-20 last:opacity-100" />
              ))}
            </div>
            Close {group}
          </div>
        ))}
      </div>
      <figcaption>Each block is one minute. The last close in each group of five feeds the SMA.</figcaption>
    </figure>
  );
}
