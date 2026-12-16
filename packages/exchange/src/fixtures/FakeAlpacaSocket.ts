/** Simulates both Alpaca endpoints. Tests can hold authorization, drop a socket, or deliver a late message. */
export class FakeAlpacaSocket extends EventTarget {
  static opened: FakeAlpacaSocket[] = [];
  static holdLogins = false;
  readonly requests: unknown[] = [];
  readonly url: string;
  closed = false;
  binaryType = 'blob';

  constructor(url: string) {
    super();
    this.url = url;
    FakeAlpacaSocket.opened.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(raw: string) {
    const request: unknown = JSON.parse(raw);
    if (typeof request === 'object' && request !== null && 'action' in request && request.action === 'auth') {
      if (!FakeAlpacaSocket.holdLogins) {
        this.authorize();
      }
      return;
    }
    this.requests.push(request);
  }

  authorize() {
    this.receive(
      this.url.endsWith('/stream')
        ? {data: {status: 'authorized'}, stream: 'authorization'}
        : [{msg: 'authenticated', T: 'success'}]
    );
  }

  bar(symbol: string) {
    this.receive([{c: 100, h: 101, l: 99, n: 1, o: 100, S: symbol, t: '2026-03-03T15:00:00Z', T: 'b', v: 10, vw: 100}]);
  }

  receive(message: unknown) {
    this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(message)}));
  }

  close() {
    this.closed = true;
    this.dispatchEvent(new Event('close'));
  }
}
