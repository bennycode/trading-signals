import type * as Playwright from 'playwright';
import type {IbkrAPI} from '../api/IbkrAPI.js';
import type {Browser, Locator, Page} from 'playwright';
import {beforeEach, describe, expect, it, vi} from 'vitest';

const mockMethods = {
  browserClose: vi.fn<() => Promise<void>>(),
  browserLaunch: vi.fn<() => Promise<Browser>>(),
  getAuthStatus: vi.fn<() => Promise<{authenticated: boolean}>>(),
  goto: vi.fn<() => Promise<void>>(),
  pageUrl: vi.fn<() => string>(),
};

const locatorBySelector = new Map<string, Locator>();

function locator(selector: string): Locator {
  const existing = locatorBySelector.get(selector);
  if (existing) {
    return existing;
  }

  const created = {
    click: vi.fn<() => Promise<void>>(),
    fill: vi.fn<(value: string) => Promise<void>>(),
    waitFor: vi.fn<() => Promise<void>>().mockRejectedValue(new Error('not visible')),
  } as unknown as Locator;
  locatorBySelector.set(selector, created);
  return created;
}

const page = {
  goto: mockMethods.goto,
  locator,
  url: mockMethods.pageUrl,
} as unknown as Page;

const browser = {
  close: mockMethods.browserClose,
  newContext: async () => ({newPage: async () => page}),
} as unknown as Browser;
mockMethods.browserLaunch.mockResolvedValue(browser);

vi.mock(
  import('playwright'),
  () =>
    ({
      chromium: {launch: mockMethods.browserLaunch},
    }) as unknown as typeof Playwright
);

vi.mock(import('../api/IbkrAPI.js'), () => ({
  IbkrAPI: class {
    static isLoopback(): boolean {
      return true;
    }

    getAuthStatus = mockMethods.getAuthStatus;
  } as unknown as typeof IbkrAPI,
}));

const {loginToIbkrGateway} = await import('./loginToIbkrGateway.js');

describe('loginToIbkrGateway', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locatorBySelector.clear();
    mockMethods.pageUrl.mockReset();
    mockMethods.pageUrl.mockReturnValue('https://localhost:5001/sso/Login?forwardTo=22&RL=1&ip2loc=on');
    mockMethods.getAuthStatus.mockResolvedValue({authenticated: true});
  });

  it('fills credentials when the login remains on the managed gateway origin', async () => {
    await loginToIbkrGateway({
      account: 'U1',
      certificateSpki: 'managed-certificate',
      gatewayUrl: 'https://localhost:5001',
      password: 'secret',
    });

    expect(mockMethods.browserLaunch).toHaveBeenCalledWith({
      args: ['--ignore-certificate-errors-spki-list=managed-certificate'],
    });
    expect(locator('#xyz-field-username').fill).toHaveBeenCalledWith('U1');
    expect(locator('#xyz-field-password').fill).toHaveBeenCalledWith('secret');
  });

  it('refuses credentials after the login navigation changes origin', async () => {
    mockMethods.pageUrl.mockReturnValue('https://attacker.invalid/login');

    await expect(
      loginToIbkrGateway({
        account: 'U1',
        certificateSpki: 'managed-certificate',
        gatewayUrl: 'https://localhost:5001',
        password: 'secret',
      })
    ).rejects.toThrow('gateway login left');

    expect(locator('#xyz-field-username').fill).not.toHaveBeenCalled();
    expect(locator('#xyz-field-password').fill).not.toHaveBeenCalled();
  });

  it('rechecks the origin before filling the password', async () => {
    mockMethods.pageUrl
      .mockReturnValueOnce('https://localhost:5001/sso/Login?forwardTo=22&RL=1&ip2loc=on')
      .mockReturnValue('https://attacker.invalid/login');

    await expect(
      loginToIbkrGateway({
        account: 'U1',
        certificateSpki: 'managed-certificate',
        gatewayUrl: 'https://localhost:5001',
        password: 'secret',
      })
    ).rejects.toThrow('gateway login left');

    expect(locator('#xyz-field-username').fill).toHaveBeenCalledWith('U1');
    expect(locator('#xyz-field-password').fill).not.toHaveBeenCalled();
  });
});
