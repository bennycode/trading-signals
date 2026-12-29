/** A page's path already carries the query of the first request, so nothing is added to it. */
export function pageRequest(
  url: string,
  params: Record<string, string | undefined>,
  nextPath: string | undefined
): [url: string, config?: {params: Record<string, string | undefined>}] {
  return nextPath ? [nextPath] : [url, {params}];
}

/** Every item of a paged list, following the path each page gives to the next one. */
export async function collectPages<T>(
  readPage: (nextPath: string | undefined) => Promise<{items: T[]; nextPagePath?: string | null | undefined}>,
  maxPages = Number.POSITIVE_INFINITY
): Promise<T[]> {
  const items: T[] = [];
  let nextPath: string | undefined;
  let pages = 0;

  do {
    const page = await readPage(nextPath);
    items.push(...page.items);
    nextPath = page.nextPagePath ?? undefined;
    pages += 1;
  } while (nextPath && pages < maxPages);

  return items;
}
