import {expect, it, vi} from 'vitest';
import {IbkrBroker} from './IbkrBroker.js';
import {IbkrGatewayHandle} from './IbkrGatewayHandle.js';

const {launcher} = vi.hoisted(() => ({
  launcher: {bindAccountId: vi.fn(), ready: Promise.resolve(), stop: vi.fn()},
}));

vi.mock('./gateway/IbkrGatewayLauncher.js', () => ({IbkrGatewayLauncher: {for: () => launcher}}));

it('binds the account once the gateway was launched', async () => {
  const handle = IbkrGatewayHandle.of({account: 'user', password: 'secret'});

  await handle?.bindAccountId('U1');
  expect(launcher.bindAccountId, 'there is nothing to bind before the launch').not.toHaveBeenCalled();

  await handle?.launch();
  await handle?.bindAccountId('U1');
  expect(launcher.bindAccountId).toHaveBeenCalledWith('U1');
});

it('leaves a gateway without credentials to whoever runs it', () => {
  expect(IbkrGatewayHandle.of({accountId: 'U1'})).toBeUndefined();
});

it('stops the gateway it started when the broker disconnects', async () => {
  const broker = new IbkrBroker({account: 'user', password: 'secret'});
  await broker.ready;

  broker.disconnect();

  await vi.waitFor(() => expect(launcher.stop).toHaveBeenCalledOnce());
});
