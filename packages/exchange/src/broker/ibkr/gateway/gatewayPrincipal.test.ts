import {expect, it} from 'vitest';
import {isSamePrincipal} from './gatewayPrincipal.js';

const login = {account: 'user', password: 'right'};

it('does not share a login in progress with a guessed username', () => {
  expect(isSamePrincipal(login, {...login})).toBe(true);
  expect(isSamePrincipal(login, {...login, password: 'wrong'})).toBe(false);
});

it('tells accounts behind one login apart', () => {
  const owner = {...login, accountId: 'U1'};

  expect(isSamePrincipal(owner, {...login, accountId: 'U1'})).toBe(true);
  expect(isSamePrincipal(owner, {...login, accountId: 'U2'})).toBe(false);
  expect(isSamePrincipal(owner, login), 'an unverified login may not adopt a verified session').toBe(false);
});
