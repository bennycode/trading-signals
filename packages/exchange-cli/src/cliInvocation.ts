import type {Command} from 'commander';
import {InvalidArgumentError} from 'commander';
import {parse} from 'ms';
import {BROKERS, type BrokerKey} from './cliBroker.js';
import type {CalendarDay} from './cliHealth.js';

export interface Options {
  all?: boolean;
  benchmark?: string;
  broker: BrokerKey;
  count?: number;
  counter?: string;
  date?: CalendarDay;
  dryRun?: boolean;
  interval?: number;
  limit?: string;
  stopLimitAtr?: string;
  live?: boolean;
  poll?: number;
  stopAtr?: string;
  table?: boolean;
  take?: number;
  timeout?: number;
}

export function invocation(command: Command) {
  const values = command.optsWithGlobals<Options>();
  if (values.counter !== undefined && !values.counter.trim()) {
    throw new InvalidArgumentError('--counter must not be blank.');
  }
  if (values.benchmark !== undefined && !values.benchmark.trim()) {
    throw new InvalidArgumentError('--benchmark must not be blank.');
  }
  const processedArgs: unknown[] = command.processedArgs;
  const args = processedArgs.filter((arg): arg is string => typeof arg === 'string');
  if (args.some(arg => !arg.trim())) {
    throw new Error('Arguments must not be blank.');
  }
  if (command.name() === 'cancel' && Boolean(values.all) === Boolean(args[1])) {
    throw new Error('Supply exactly one of <orderId> or --all.');
  }
  return {
    args,
    command: command.name(),
    count: values.count ?? 10,
    interval: values.interval ?? parse('1m'),
    key: values.broker,
    poll: values.poll ?? BROKERS[values.broker].pollInterval,
    take: values.take ?? Infinity,
    timeout: values.timeout ?? parse('5m'),
    values,
  };
}
