import {describe, expect, it, vi} from 'vitest';
import type {IbkrAPI} from '../api/IbkrAPI.js';
import type {IbkrLoginOptions} from './loginToIbkrGateway.js';
import {IbkrGatewayStage} from './IbkrGatewayState.js';
import type {StartedGateway} from './startIbkrGateway.js';

const managedGateway = {certificateSpki: 'managed-certificate'} as StartedGateway;

const mockMethods = {
  ensureGateway: vi.fn<() => Promise<void>>(),
  getAccounts: vi.fn<IbkrAPI['getAccounts']>(),
  getAuthStatus: vi.fn<IbkrAPI['getAuthStatus']>(),
  isAuthenticated: vi.fn<(gatewayUrl: string) => Promise<boolean>>(),
  loginToIbkrGateway: vi.fn<(options: IbkrLoginOptions) => Promise<void>>(),
  startGateway: vi.fn<() => Promise<StartedGateway>>().mockResolvedValue(managedGateway),
  stopGateway: vi.fn<(child: unknown) => void>(),
};

/*
 * Without this the launcher's own port probe makes a real request to a dead port and waits out
 * `@retry`, which costs seconds per test for an answer the test already decides.
 */
vi.mock(import('../api/IbkrAPI.js'), async importActual => ({
  ...(await importActual()),
  IbkrAPI: class {
    static readonly URL_GATEWAY = 'https://localhost:5001';
    getAccounts = mockMethods.getAccounts;
    getAuthStatus = mockMethods.getAuthStatus;
  } as unknown as typeof IbkrAPI,
}));

/*
 * Wrapped rather than passed by reference: `vi.mock` is hoisted above `mockMethods`, so naming a
 * property in the factory body reads it before initialization. An arrow defers that to call time.
 */
vi.mock(import('./loginToIbkrGateway.js'), () => ({
  isAuthenticated: (gatewayUrl: string) => mockMethods.isAuthenticated(gatewayUrl),
  loginToIbkrGateway: (options: IbkrLoginOptions) => mockMethods.loginToIbkrGateway(options),
}));

vi.mock(import('./startIbkrGateway.js'), () => ({
  ensureGateway: () => mockMethods.ensureGateway(),
  startGateway: () => mockMethods.startGateway(),
  stopGateway: (child: unknown) => mockMethods.stopGateway(child),
}));

const {IbkrGatewayLauncher} = await import('./IbkrGatewayLauncher.js');

const credentials = {account: 'U1', password: 'secret'};

// Not concurrent: the launcher is shared per gateway address, which a parallel run would interleave.
describe('IbkrGatewayLauncher', {concurrent: false}, () => {
  const launcherFor = (
    gatewayUrl: string,
    onStateChange?: (state: {stage: string}) => void,
    overrides?: Partial<{account: string; accountId: string; paper: boolean; password: string}>
  ): ReturnType<typeof IbkrGatewayLauncher.for> =>
    IbkrGatewayLauncher.for({...credentials, ...overrides, gatewayUrl, onStateChange});

  it('reuses an already-authenticated gateway for its verified account', async () => {
    vi.clearAllMocks();
    mockMethods.isAuthenticated.mockResolvedValue(true);
    mockMethods.getAccounts.mockResolvedValue({accounts: ['U1'], selectedAccount: 'U1'});

    const launcher = launcherFor('https://localhost:6001', undefined, {accountId: 'U1'});
    await launcher.ready;

    expect(
      mockMethods.loginToIbkrGateway,
      'logging in again would push to the phone for nothing, turning one tap a day into one per process start'
    ).not.toHaveBeenCalled();
    expect(launcher.state.stage).toBe(IbkrGatewayStage.AUTHENTICATED);
    launcher.stop();
  });

  it('refuses to adopt an authenticated session during credential enrollment', async () => {
    vi.clearAllMocks();
    mockMethods.isAuthenticated.mockResolvedValue(true);

    const launcher = launcherFor('https://localhost:6011');

    await expect(
      launcher.ready,
      'arbitrary credentials must not pass merely because another owner is already authenticated'
    ).rejects.toThrow(/no verified IBKR account ID/);
    expect(mockMethods.loginToIbkrGateway).not.toHaveBeenCalled();
    launcher.stop();
  });

  it('refuses an authenticated session serving another verified account', async () => {
    vi.clearAllMocks();
    mockMethods.isAuthenticated.mockResolvedValue(true);
    mockMethods.getAccounts.mockResolvedValue({accounts: ['U1'], selectedAccount: 'U1'});

    const launcher = launcherFor('https://localhost:6012', undefined, {accountId: 'U2'});

    await expect(launcher.ready).rejects.toThrow(/does not serve the account previously verified/);
    launcher.stop();
  });

  it('releases a refused enrollment so the verified principal can reclaim the gateway', async () => {
    vi.clearAllMocks();
    mockMethods.isAuthenticated.mockResolvedValue(true);
    mockMethods.getAccounts.mockResolvedValue({accounts: ['U1'], selectedAccount: 'U1'});
    const refused = launcherFor('https://localhost:6014', undefined, {account: 'attacker', password: 'guess'});
    await expect(refused.ready).rejects.toThrow(/no verified IBKR account ID/);

    const verified = launcherFor('https://localhost:6014', undefined, {accountId: 'U1'});
    await expect(verified.ready).resolves.toBeUndefined();
    expect(verified).not.toBe(refused);
    verified.stop();
  });

  it('reports that it is waiting on the second factor rather than appearing hung', async () => {
    vi.clearAllMocks();
    mockMethods.getAuthStatus.mockRejectedValue(new Error('nothing listening'));
    mockMethods.isAuthenticated.mockResolvedValue(false);
    mockMethods.loginToIbkrGateway.mockResolvedValue();
    const stages: string[] = [];

    const launcher = launcherFor('https://localhost:6002', state => stages.push(state.stage));
    await launcher.ready;

    expect(stages, 'a caller needs this to tell a phone tap from a stall').toContain(
      IbkrGatewayStage.AWAITING_TWO_FACTOR
    );
    expect(
      mockMethods.startGateway,
      'a free port is brought up by the managed gateway before login'
    ).toHaveBeenCalled();
    expect(
      mockMethods.loginToIbkrGateway,
      'the ordinary credentials-only flow still logs in after its managed gateway starts'
    ).toHaveBeenCalledWith(expect.objectContaining({certificateSpki: managedGateway.certificateSpki}));
    launcher.stop();
  });

  it('refuses to send credentials to a pre-existing unauthenticated listener', async () => {
    vi.clearAllMocks();
    mockMethods.isAuthenticated.mockResolvedValue(false);
    mockMethods.getAuthStatus.mockResolvedValue({authenticated: false} as never);

    const launcher = launcherFor('https://localhost:6006');

    await expect(launcher.ready).rejects.toThrow('pre-existing listener');
    expect(
      mockMethods.startGateway,
      'a listener the launcher did not create must not suppress startup and become the credential target'
    ).not.toHaveBeenCalled();
    expect(
      mockMethods.loginToIbkrGateway,
      'an attacker-controlled login form must never receive the stored username or password'
    ).not.toHaveBeenCalled();
    launcher.stop();
  });

  it('shares one launcher per gateway address', () => {
    vi.clearAllMocks();
    const first = launcherFor('https://localhost:6003');
    const second = launcherFor('https://localhost:6003');

    expect(second, 'two launchers on one port would each download and start the gateway').toBe(first);
    first.stop();
  });

  it('refuses to share a gateway address across credential principals', () => {
    vi.clearAllMocks();
    const first = launcherFor('https://localhost:6013');

    expect(
      () => launcherFor('https://localhost:6013', undefined, {account: 'attacker', password: 'guess'}),
      'a second owner must not inherit the first owner\'s launcher or authenticated session'
    ).toThrow(/reserved for another stored principal/);
    first.stop();
  });

  it('does not stop a gateway it did not start', async () => {
    vi.clearAllMocks();
    mockMethods.isAuthenticated.mockResolvedValue(true);
    mockMethods.getAccounts.mockResolvedValue({accounts: ['U1'], selectedAccount: 'U1'});

    const launcher = launcherFor('https://localhost:6004', undefined, {accountId: 'U1'});
    await launcher.ready;
    launcher.stop();

    expect(
      mockMethods.stopGateway,
      'a gateway that was already running serves the rest of the machine too'
    ).not.toHaveBeenCalled();
  });

  it('surfaces a login failure as the reason, not as a later 401', async () => {
    vi.clearAllMocks();
    mockMethods.getAuthStatus.mockRejectedValue(new Error('nothing listening'));
    mockMethods.isAuthenticated.mockResolvedValue(false);
    mockMethods.loginToIbkrGateway.mockRejectedValue(new Error('IBKR rejected the password'));

    const launcher = launcherFor('https://localhost:6005');

    await expect(launcher.ready).rejects.toThrow('IBKR rejected the password');
    expect(launcher.state.stage).toBe(IbkrGatewayStage.FAILED);
    launcher.stop();
  });
});
