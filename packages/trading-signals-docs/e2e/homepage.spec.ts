import {expect, test} from '@playwright/test';

import {HomePage} from './pages/HomePage';

test.describe('Homepage', () => {
  test('renders the introduction and the indicator categories', async ({page}) => {
    const homePage = new HomePage(page);
    await homePage.goto();

    await expect(page.getByRole('heading', {level: 1, name: 'Typed Trader'})).toBeVisible();
    await expect(page.getByRole('link', {exact: true, name: 'trading-signals'})).toHaveAttribute(
      'href',
      'https://www.npmjs.com/package/trading-signals'
    );
    for (const category of ['Trend Indicators', 'Momentum Indicators', 'Volatility Indicators', 'Volume Indicators']) {
      await expect(page.getByRole('navigation').getByRole('button', {name: category})).toBeVisible();
    }
  });

  test('follows the moving average example from a backtest to a paper account', async ({page}) => {
    const homePage = new HomePage(page);
    await homePage.goto();

    await page.getByRole('link', {name: 'Run the AMD backtest'}).click();
    await expect(page.getByRole('heading', {level: 1})).toHaveText('Build and test a strategy');
    await expect(page).toHaveURL(/\/guides\/strategies#2-backtest-the-strategy$/);
    await expect(page.getByRole('heading', {name: '2. Backtest the strategy'})).toBeInViewport();
    await expect(page.getByText('Each block is one minute.')).toBeVisible();

    await page.getByRole('link', {name: 'connect a paper account'}).click();
    await expect(page.getByRole('heading', {level: 1})).toHaveText('Connect a broker');
    await expect(page.getByRole('heading', {name: /Mix and match market data/})).toBeVisible();
  });

  test('navigates from the sidebar to an indicator page', async ({page}) => {
    const homePage = new HomePage(page);
    await homePage.goto();

    await homePage.openIndicator('Trend Indicators', 'EMA');

    await expect(page).toHaveURL(/\/indicators\/trend\/ema$/);
    await expect(page.getByRole('heading', {level: 1})).toContainText('EMA');
  });
});
