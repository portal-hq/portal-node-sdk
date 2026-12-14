// A `fetch` that records each request and answers from a script, one entry per call.
export type RecordedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | undefined;
};

type Reply = Response | (() => Response) | 'hang';

export function fakeFetch(...replies: Reply[]) {
  const requests: RecordedRequest[] = [];
  const fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const text = typeof init.body === 'string' ? init.body : undefined;
    requests.push({
      url: String(input),
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: text === undefined ? undefined : JSON.parse(text),
      signal: init.signal ?? undefined,
    });
    const reply = replies.shift();
    if (!reply) throw new Error(`fakeFetch: no reply scripted for request ${requests.length}`);
    // `hang` never answers, like a stuck connection; it settles only when the request's signal aborts.
    if (reply === 'hang') {
      return new Promise((_, reject) => {
        const signal = init.signal;
        if (signal?.aborted) return reject(signal.reason);
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    if (init.signal?.aborted) throw init.signal.reason;
    return typeof reply === 'function' ? reply() : reply;
  };
  return { fetch: fetch as typeof globalThis.fetch, requests };
}

export const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init, headers: { 'content-type': 'application/json', ...init.headers } });

export const text = (body: string, init: ResponseInit = {}) =>
  new Response(body, { status: 200, ...init, headers: { 'content-type': 'text/plain; charset=utf-8', ...init.headers } });

/** Waits for a call without throwing, so a test can advance fake timers before looking at the outcome. */
export const settle = <T>(p: Promise<T>): Promise<{ value: T; error?: never } | { value?: never; error: any }> =>
  p.then((value) => ({ value }), (error: unknown) => ({ error }));
