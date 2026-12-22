import {CollapsibleCard} from '../../components/CollapsibleCard';
import {Chart as HighchartsChart} from '@highcharts/react';
import {SuperTrend as SuperTrendClass, TradingSignal} from 'trading-signals';
import type {ReactNode} from 'react';
import type {Candle} from '@typedtrader/exchange';
import {createSharedTooltipFormatter, type ChartDataPoint} from '../../components/Chart';
import {NotAvailable} from '../../components/NotAvailable';
import PriceChart, {type PriceData} from '../../components/PriceChart';
import {formatDate} from '../../utils/formatDate';
import {collectPriceData} from '../../utils/renderUtils';
import type {IndicatorConfig} from '../../utils/types';

const renderSuperTrend = (config: IndicatorConfig, selectedCandles: Candle[]) => {
  const st = new SuperTrendClass();
  const chartDataClose: ChartDataPoint[] = [];
  const chartDataUptrend: ChartDataPoint[] = [];
  const chartDataDowntrend: ChartDataPoint[] = [];
  const priceData: PriceData[] = [];
  const sampleValues: {period: number; date: string; close: number; supertrend: ReactNode; trend: ReactNode}[] = [];

  selectedCandles.forEach((candle, idx) => {
    const result = st.add({close: Number(candle.close), high: Number(candle.high), low: Number(candle.low)});
    chartDataClose.push({x: idx + 1, y: Number(candle.close)});
    chartDataUptrend.push({x: idx + 1, y: result?.trend === TradingSignal.BULLISH ? result.supertrend : null});
    chartDataDowntrend.push({x: idx + 1, y: result?.trend === TradingSignal.BEARISH ? result.supertrend : null});

    priceData.push(collectPriceData(candle, idx));

    sampleValues.push({
      close: Number(candle.close),
      date: formatDate(candle.openTimeInISO),
      period: idx + 1,
      supertrend: result ? result.supertrend.toFixed(2) : <NotAvailable />,
      trend: result ? result.trend : <NotAvailable />,
    });
  });

  return (
    <div className="space-y-6">
      <div className="demo-card">
        <HighchartsChart
          options={{
            chart: {backgroundColor: 'transparent', height: 300, type: 'line'},
            credits: {enabled: false},
            legend: {enabled: true, itemStyle: {color: '#e2e8f0'}},
            plotOptions: {line: {lineWidth: 2, marker: {enabled: true, radius: 3}}},
            series: [
              {
                color: '#94a3b8',
                data: chartDataClose.map(point => [point.x, point.y]),
                marker: {fillColor: '#94a3b8'},
                name: 'Close',
                type: 'line',
              },
              {
                color: '#10b981',
                data: chartDataUptrend.map(point => [point.x, point.y]),
                marker: {fillColor: '#10b981'},
                name: 'Uptrend (support)',
                type: 'line',
              },
              {
                color: '#ef4444',
                data: chartDataDowntrend.map(point => [point.x, point.y]),
                marker: {fillColor: '#ef4444'},
                name: 'Downtrend (resistance)',
                type: 'line',
              },
            ],
            title: {style: {color: '#e2e8f0', fontSize: '16px', fontWeight: '600'}, text: 'SuperTrend (10, 3)'},
            tooltip: {
              backgroundColor: '#1e293b',
              borderColor: '#475569',
              formatter: createSharedTooltipFormatter(),
              shared: true,
              style: {color: '#e2e8f0'},
            },
            xAxis: {
              gridLineColor: '#334155',
              labels: {style: {color: '#94a3b8'}},
              title: {style: {color: '#94a3b8'}, text: 'Period'},
            },
            yAxis: {
              gridLineColor: '#334155',
              labels: {style: {color: '#94a3b8'}},
              title: {style: {color: '#94a3b8'}, text: 'Price'},
            },
          }}
        />
      </div>

      <PriceChart title="Input Prices" data={priceData} />

      <CollapsibleCard title="All Sample Values">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b demo-divider">
                <th className="text-left py-2 px-3 demo-muted font-medium">Period</th>
                <th className="text-left py-2 px-3 demo-muted font-medium">Date</th>
                <th className="text-left py-2 px-3 demo-muted font-medium">Close</th>
                <th className="text-left py-2 px-3 demo-muted font-medium">SuperTrend</th>
                <th className="text-left py-2 px-3 demo-muted font-medium">Trend</th>
              </tr>
            </thead>
            <tbody>
              {sampleValues.map((row, idx) => (
                <tr key={idx} className="border-b demo-divider">
                  <td className="py-2 px-3 demo-text font-mono">{row.period}</td>
                  <td className="py-2 px-3 demo-text">{row.date}</td>
                  <td className="py-2 px-3 demo-text">${row.close.toFixed(2)}</td>
                  <td className="py-2 px-3 demo-text font-mono">{row.supertrend}</td>
                  <td className="py-2 px-3 demo-text font-mono">{row.trend}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CollapsibleCard>
    </div>
  );
};

export const SuperTrend: IndicatorConfig = {
  color: '#10b981',
  createIndicator: () => new SuperTrendClass(),
  customRender: renderSuperTrend,
  description: 'SuperTrend',
  details:
    'SuperTrend returns a trend direction and a price level based on the average true range (ATR). In an uptrend, the level trails below the price. A close below that level switches the trend to bearish and moves the line above the price. A close above the upper line reverses the switch.',
  id: 'supertrend',
  name: 'SuperTrend',
  type: 'custom',
};
