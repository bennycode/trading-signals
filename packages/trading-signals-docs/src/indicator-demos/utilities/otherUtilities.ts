import type {UtilityInfoConfig} from './types';

export const otherUtilities: UtilityInfoConfig[] = [
  {
    description: 'Find the first quartile, median, or third quartile of a series.',
    details:
      'Pass 0.25 for the first quartile, 0.5 for the median, or 0.75 for the third quartile. For closing prices of 100, 102, and 104, the median is 102.',
    id: 'quartile',
    kind: 'info',
    name: 'getQuartile',
    signature: 'getQuartile(values: number[], q: 0.25 | 0.5 | 0.75): number',
  },
  {
    description: 'Divide a price range into evenly spaced levels.',
    details:
      'Three arithmetic levels from 100 to 110 give you 100, 105, and 110. Geometric spacing uses equal percentage changes. Set tickSize to round each price to a trading increment.',
    id: 'grid',
    kind: 'info',
    name: 'getGrid',
    signature:
      "getGrid({ lower, upper, levels, spacing, tickSize? }): number[]\n// spacing: 'arithmetic' | 'geometric'",
  },
  {
    description: 'Calculate a position size from a risk budget and a stop price.',
    details:
      'With a $10,000 account, a 1% budget allows for a $100 loss. An entry at $50 and a stop at $47.50 put $2.50 per share at risk, giving 40 shares before fees or slippage. Check available cash and the broker’s quantity limits separately.',
    id: 'position-size',
    kind: 'info',
    name: 'getPositionSize',
    signature:
      'getPositionSize(accountValue: number, riskPercent: number, entryPrice: number, stopPrice: number): number',
  },
  {
    description: 'Count consecutive price increases or decreases.',
    details:
      "For prices of 100, 102, 104, and 103, the upward streak lasts two moves and gains 4%. Pass 'up' to find rising streaks or 'down' to find falling ones.",
    id: 'streaks',
    kind: 'info',
    name: 'getStreaks',
    signature:
      "getStreaks(prices: number[], keepSide: 'up' | 'down'): Streak[]\n// type Streak = { length: number; percentage: number }",
  },
  {
    description: 'Check the day of the week in a specific time zone.',
    details:
      "At 01:00 UTC on a Monday in January, it is still Sunday in New York. Pass 'America/New_York' to isSunday to check that date in the exchange’s time zone. Omit the date to check the current time.",
    id: 'weekday-helpers',
    kind: 'info',
    name: 'isMonday / isTuesday / …',
    signature: 'isMonday(timezone: string, date?: Date): boolean\n// also: isTuesday, isWednesday, …, isSunday',
  },
  {
    description: 'Keep a fixed number of the latest values in an array.',
    details:
      'Start with [98, 100, 102] and set maxLength to 3. Appending 104 removes and returns 98. Set replace to true to update the last value in place. If no value leaves the array, the function returns null.',
    id: 'push-update',
    kind: 'info',
    name: 'pushUpdate',
    signature: 'pushUpdate<T>({ array, item, maxLength, replace }: PushUpdateOptions<T>): T | null | undefined',
  },
];
