import {SmaWindow} from '../../../components/SmaWindow';

A simple moving average gives each price the same weight. Its **period** tells you how many closing prices to include. For example, `SMA(5)` averages the last five closes.

When the sixth candle closes at 104, the window moves forward by one candle. Switch the period from 5 to 3 to see how the same new price affects a shorter average.

<SmaWindow initialPeriod={5} />
