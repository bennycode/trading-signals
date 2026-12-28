import {createRequire} from 'node:module';
import * as path from 'node:path';
import {defineConfig} from 'vocs/config';
import {indicatorSidebar} from './src/sidebar.generated';

const require = createRequire(import.meta.url);

export default defineConfig({
  description:
    'Calculate technical indicators, test trading strategies, and connect automated trading bots to brokers with TypeScript.',
  renderStrategy: 'full-static',
  sidebar: [
    {
      link: '/',
      text: 'Getting Started',
    },
    {
      collapsed: true,
      items: [
        {link: '/basics/glossary', text: 'Trading Glossary'},
        {link: '/basics/indicator-types', text: 'Indicator Types'},
      ],
      text: 'Trading Basics',
    },
    {
      collapsed: false,
      items: [
        {link: '/strategy-building/wins-and-losses', text: 'Wins and Losses'},
        {link: '/strategy-building/when-to-exit', text: 'When to Hold or Sell'},
        {link: '/basics/risk-management', text: 'Risk Management'},
        {link: '/guides/strategies', text: 'Build and Test a Strategy'},
      ],
      text: 'Strategy Building',
    },
    {
      link: '/guides/brokers',
      text: 'Connect a Broker',
    },
    ...indicatorSidebar.map(section => ({
      collapsed: true,
      items: section.items,
      text: section.text,
    })),
    {
      link: '/indicators/utilities',
      text: 'Utility Functions',
    },
    {
      link: '/backtest',
      text: 'Backtesting',
    },
  ],
  title: 'Typed Trader',
  twoslash: {
    twoslashOptions: {
      /*
       * The monorepo root pins TypeScript 7 (native, no JS API and no lib.*.d.ts files), which
       * Twoslash cannot use. This package pins TypeScript 5 locally, and Twoslash needs to be
       * pointed at its lib directory explicitly so @typescript/vfs finds the default libs.
       */
      tsLibDirectory: path.dirname(require.resolve('typescript')),
    },
  },
});
