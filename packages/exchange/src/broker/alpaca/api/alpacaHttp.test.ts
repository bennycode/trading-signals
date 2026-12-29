import {expect, it} from 'vitest';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {undefinedWhenMissing} from './alpacaHttp.js';

const failure = (status: number) => new SimplifiedHttpError({data: {}, status});

it('takes a 404 for an answer and nothing else', async () => {
  await expect(undefinedWhenMissing(Promise.reject(failure(404)))).resolves.toBeUndefined();
  await expect(
    undefinedWhenMissing(Promise.reject(failure(500))),
    'an outage must not read as an order that never arrived'
  ).rejects.toThrow();
});
