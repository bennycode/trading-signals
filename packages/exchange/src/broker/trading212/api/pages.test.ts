import {expect, it} from 'vitest';
import {collectPages, pageRequest} from './pages.js';

const readPage = async (nextPath: string | undefined) => {
  const page = Number(nextPath ?? 1);
  return {items: [page], nextPagePath: page < 3 ? `${page + 1}` : null};
};

it('follows the pages to the last one or to the limit', async () => {
  await expect(collectPages(readPage)).resolves.toEqual([1, 2, 3]);
  await expect(collectPages(readPage, 2)).resolves.toEqual([1, 2]);
});

it("keeps the first page's query out of the following requests", () => {
  expect(pageRequest('/orders', {limit: '50'}, undefined)).toEqual(['/orders', {params: {limit: '50'}}]);
  expect(pageRequest('/orders', {limit: '50'}, '/orders?cursor=2')).toEqual(['/orders?cursor=2']);
});
