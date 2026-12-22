import {LinearRegression as LinearRegressionClass} from 'trading-signals';
import {NotAvailable} from '../../components/NotAvailable';
import {buildTableColumns} from '../../utils/tableColumns';
import type {SingleIndicatorConfig} from '../../utils/types';

export const LinearRegression: SingleIndicatorConfig<LinearRegressionClass> = {
  chartTitle: 'Linear Regression (14)',
  color: '#ec4899',
  createIndicator: () => new LinearRegressionClass(14),
  description: 'Linear Regression',
  details:
    'Linear regression fits a straight line to the last 14 closes in this example. The `slope` is the change in the fitted price per candle. The `intercept` is the fitted price at the first candle, and `prediction` extends the line one candle beyond the window.',
  getTableColumns: indicator =>
    buildTableColumns({
      extra: [
        {
          className: 'demo-text font-mono py-2 px-3',
          header: 'Slope',
          key: 'slope',
          render: val => (typeof val === 'number' ? val.toFixed(4) : <NotAvailable />),
        },
      ],
      indicator,
      inputs: ['close'],
    }),
  id: 'linreg',
  name: 'LINREG',
  processData: (indicator, candle) => {
    indicator.add(Number(candle.close));
    const full = indicator.isStable ? indicator.getResult() : null;
    return {
      close: Number(candle.close),
      result: full?.prediction ?? null,
      slope: full?.slope ?? null,
    };
  },
  type: 'single',
  yAxisLabel: 'Price',
};
