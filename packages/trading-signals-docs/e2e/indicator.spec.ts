import {expect, test} from '@playwright/test';

import {IndicatorPage} from './pages/IndicatorPage';

test.describe('Indicator page', () => {
  test('renders the SMA chart when opening the example directly', async ({page}) => {
    const indicatorPage = new IndicatorPage(page);
    await indicatorPage.goto('trend', 'sma');

    await expect(page.getByRole('heading', {level: 1})).toHaveText('Simple Moving Average (SMA)');
    await expect(page.locator('.highcharts-root').first()).toContainText('SMA (5)');
    const period = page.getByRole('group', {name: 'SMA period'});
    await expect(page.getByText('SMA(5) = 101', {exact: true})).toBeVisible();
    await period.getByRole('button', {name: '3'}).click();
    await expect(page.getByRole('img', {exact: true, name: 'Closes in the average: 98, 100, 102'})).toBeVisible();
    await expect(page.getByRole('img', {exact: true, name: 'Closes in the average: 100, 102, 104'})).toBeVisible();
    await expect(page.getByText('SMA(3) = 102', {exact: true})).toBeVisible();

    await indicatorPage.selectDataset('sideways-pg');
    await expect(page.getByText('Procter & Gamble ranging market - Oct 2025 (1h)')).toBeVisible();
  });

  test('switching the market regime updates the hydrated demo', async ({page}) => {
    const indicatorPage = new IndicatorPage(page);
    await indicatorPage.goto('trend', 'ema');

    await indicatorPage.selectDataset('downtrend');

    await expect(page.getByText('Falling market - prices trending downward (1d)')).toBeVisible();
    await expect(page.locator('.highcharts-root').first(), 'Highcharts renders the indicator chart').toBeVisible();
  });
});
