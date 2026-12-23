import {expect, test} from '@playwright/test';

import {BacktestPage} from './pages/BacktestPage';

test.describe('Backtest page', () => {
  test('runs a backtest in the browser and shows the baseline', async ({page}) => {
    const backtestPage = new BacktestPage(page);
    await backtestPage.goto();

    await backtestPage.run();

    await expect(page.getByRole('heading', {name: 'Selected Strategy'})).toBeVisible();
    await expect(page.getByRole('heading', {name: 'Buy & Hold Baseline'})).toBeVisible();
  });

  test('reproduces the SMA crossover example on both synthetic datasets', async ({page}) => {
    const backtestPage = new BacktestPage(page);
    await backtestPage.goto();

    await page.getByRole('button', {name: 'Synthetic Uptrend'}).click();
    await page.getByRole('combobox').selectOption({label: 'SMA Crossover'});
    await backtestPage.run();
    await expect(page.getByText('Backtest complete — 0 trades simulated')).toBeVisible();

    await page.getByRole('button', {name: 'Synthetic Sideways'}).click();
    await backtestPage.run();
    await expect(page.getByText('Backtest complete — 4 trades simulated')).toBeVisible();
  });
});
