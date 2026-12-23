export class SimplifiedHttpError extends Error {
  readonly status: number;
  readonly data: unknown;
  readonly url: string;

  constructor(params: {
    status: number | undefined;
    statusText?: string | undefined;
    data: unknown;
    url?: string | undefined;
  }) {
    const status = params.status ?? 0;
    const statusText = params.statusText ?? 'Unknown Error';
    const url = withoutQuery(params.url) ?? 'Unknown URL';
    const bodyText = typeof params.data === 'string' ? params.data : JSON.stringify(params.data);
    // A proxy's HTML error page says nothing the status does not, and users read this message.
    const isHtml = /^\s*</.test(bodyText ?? '');
    super(`${status} ${statusText} at ${url}${isHtml ? '' : `: ${bodyText}`}`);
    this.name = 'SimplifiedHttpError';
    this.status = status;
    this.data = params.data;
    this.url = url;
  }
}

/** Query strings can contain credentials and must not be retained in errors or their messages. */
function withoutQuery(url: string | undefined): string | undefined {
  if (url === undefined) {
    return undefined;
  }
  const queryStart = url.indexOf('?');
  const fragmentStart = url.indexOf('#');
  if (queryStart === -1 || (fragmentStart !== -1 && fragmentStart < queryStart)) {
    return url;
  }
  return url.slice(0, queryStart) + (fragmentStart === -1 ? '' : url.slice(fragmentStart));
}
