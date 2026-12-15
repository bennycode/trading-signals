# Explore the labeled candle datasets

To choose fixtures for an indicator test, compare the synthetic regimes first,
then select one of the historical series to inspect its gaps and volume spikes.
The selector uses each dataset's existing regime label and description.

Copy `index.html` to a new, empty directory outside the workspace. Run these
commands there with Node.js 22.12+ and open the local URL in a WebGL 2 browser.

```sh
npm init -y
npm install vite@6 @typedtrader/candles@0.2.5 https://github.com/OpenByteInc/dinger-charts/releases/download/v0.1.0/dinger-charts-0.1.0.tgz
npx vite
```

The example uses the published datasets. It passes `openTimeInMillis` through
unchanged and converts the decimal strings to numbers only for display, leaving
the imported fixtures intact. Dinger Charts estimates volume at price from each
bar's range. Volume units can vary across datasets.
