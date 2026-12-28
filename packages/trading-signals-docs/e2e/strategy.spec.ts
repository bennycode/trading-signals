import {expect, test} from '@playwright/test';

test('explains the selected hourly candle and its trading volume', async ({page}) => {
  await page.goto('/guides/strategies#what-is-a-candle');

  const chart = page.getByRole('figure', {name: 'Hourly AMD candles and trading volume'});
  const candles = chart.locator('.highcharts-candlestick-series .highcharts-point');
  const bars = chart.locator('.highcharts-column-series .highcharts-point');
  const caption = chart.locator('figcaption');
  await expect(candles).toHaveCount(6);
  await expect(bars).toHaveCount(6);
  await expect(chart.getByRole('button', {name: 'Previous hour'})).toBeDisabled();
  await expect(chart.getByText('10:00–11:00')).toBeVisible();
  await expect(caption).toContainText('Red candle. AMD opened at $100 and closed at $99');
  await expect(caption).toContainText('240 shares');

  await candles.nth(1).click();
  await expect(chart.getByText('11:00–12:00')).toBeVisible();
  await expect(caption).toContainText('Green candle. AMD opened at $99 and closed at $101');
  await expect(caption).toContainText('480 shares');

  await bars.first().click();
  await expect(caption).toContainText('240 shares');
  await chart.getByRole('button', {name: 'Next hour'}).click();
  await expect(caption).toContainText('480 shares');
});
