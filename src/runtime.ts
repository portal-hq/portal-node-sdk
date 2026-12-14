// The request function every generated method calls.
import { errorFromResponse } from './errors.js';
import { version } from './version.js';

/** Settings shared by every call a client makes. */
export type ApiConfig = {
  /** Fills any bearer security scheme. */
  apiKey?: string;
  /** Credentials by security scheme name, for schemes other than the bearer key. */
  auth?: Record<string, string>;
  baseUrl: string;
  fetch?: typeof fetch;
  /** Milliseconds per attempt. */
  timeout?: number;
  /** Retries for a GET that fails with 429, 5xx or a network error. */
  maxRetries?: number;
};

/** Options for one call. */
export type CallOptions = {
  /** Aborts the call, including any retry wait. */
  signal?: AbortSignal;
  /** Milliseconds per attempt, overriding the client's timeout. */
  timeout?: number;
  /** Retries for a GET, overriding the client's `maxRetries`. `0` turns them off. */
  maxRetries?: number;
  /** Extra HTTP headers for this call. */
  headers?: Record<string, string>;
};

type Scheme = { scheme: string; type: 'bearer' | 'header'; name?: string };

export type Operation = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  path: string;
  pathParams: string[];
  query: string[];
  headers: Record<string, string>; // request key -> HTTP header name
  body: 'none' | 'flat' | 'key';
  security: Scheme[][]; // alternatives; each needs all its schemes. [] = no auth.
};

export async function request(config: ApiConfig, op: Operation, req: Record<string, unknown> = {}, opts: CallOptions = {}) {
  const rest = { ...req };
  let path = op.path;
  for (const name of op.pathParams) {
    path = path.replace(`{${name}}`, encodeURIComponent(String(rest[name])));
    delete rest[name];
  }
  // OpenAPI's default for query arrays (style: form, explode: true): repeat the key.
  const qs = new URLSearchParams();
  for (const name of op.query) {
    const value = rest[name];
    if (Array.isArray(value)) value.forEach((v) => qs.append(name, String(v)));
    else if (value !== undefined && value !== null) qs.set(name, String(value));
    delete rest[name];
  }
  const headers: Record<string, string> = { 'user-agent': `portal-node-sdk/${version}`, ...authHeaders(config, op) };
  for (const [key, header] of Object.entries(op.headers)) {
    if (rest[key] !== undefined) headers[header.toLowerCase()] = String(rest[key]);
    delete rest[key];
  }
  const body = op.body === 'flat' ? rest : op.body === 'key' ? rest.body : undefined;
  if (body !== undefined) headers['content-type'] = 'application/json';
  for (const [k, v] of Object.entries(opts.headers ?? {})) headers[k.toLowerCase()] = v;

  const url = `${config.baseUrl.replace(/\/+$/, '')}${path}${qs.size ? `?${qs}` : ''}`;
  const init: RequestInit = { method: op.method, headers, body: body === undefined ? undefined : JSON.stringify(body) };
  const timeout = opts.timeout ?? config.timeout ?? DEFAULT_TIMEOUT;
  const maxRetries = opts.maxRetries ?? config.maxRetries ?? DEFAULT_MAX_RETRIES;

  // Only reads retry: retrying a call that changes state could apply it twice.
  for (let attempt = 0; ; attempt++) {
    const result = await send(config.fetch ?? fetch, url, init, timeout, opts.signal);
    const canRetry = op.method === 'GET' && attempt < maxRetries;
    if ('networkError' in result) {
      if (!canRetry) throw result.networkError;
      await sleep(backoff(attempt), opts.signal);
      continue;
    }
    const { res, text } = result;
    if (res.ok) {
      if (!text) return undefined;
      return res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    }
    if (canRetry && (res.status === 429 || res.status >= 500)) {
      const delay = retryDelay(res.headers.get('retry-after'), attempt);
      if (delay !== undefined) {
        await sleep(delay, opts.signal);
        continue;
      }
    }
    throw errorFromResponse(res, text);
  }
}

const DEFAULT_TIMEOUT = 60_000;
const DEFAULT_MAX_RETRIES = 2;
const BACKOFF_BASE = 500;
const MAX_RETRY_AFTER = 60_000;

// One attempt, body included, under its own timeout. A timeout rejects with a `TimeoutError` DOMException and an
// abort with the caller's reason, as `fetch` itself does. Any other failure (a reset connection) is returned, so the
// caller can decide whether to retry.
async function send(
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
  timeout: number,
  signal: AbortSignal | undefined,
): Promise<{ res: Response; text: string } | { networkError: unknown }> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException(`Portal API call timed out after ${timeout} ms`, 'TimeoutError')), timeout);
  try {
    const res = await doFetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    return { res, text };
  } catch (error) {
    if (controller.signal.aborted) throw error;
    return { networkError: error };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// Milliseconds before the next attempt, or undefined when the server asks for a longer wait than we'd make.
function retryDelay(retryAfter: string | null, attempt: number): number | undefined {
  if (retryAfter) {
    const ms = /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
    if (!Number.isNaN(ms)) return ms > MAX_RETRY_AFTER ? undefined : Math.max(0, ms);
  }
  return backoff(attempt);
}

const backoff = (attempt: number) => BACKOFF_BASE * 2 ** attempt * (0.5 + Math.random() / 2);

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function authHeaders(config: ApiConfig, op: Operation): Record<string, string> {
  if (!op.security.length) return {};
  const creds = config.auth ?? {};
  const credential = (s: Scheme) => creds[s.scheme] ?? (s.type === 'bearer' ? config.apiKey : undefined);
  // Send whatever credentials we hold and let the API answer 401: a spec can be stricter than the API.
  const met = op.security.find((alt) => alt.every(credential)) ?? op.security[0] ?? [];
  return Object.fromEntries(
    met.filter(credential).map((s) => (s.type === 'bearer' ? ['authorization', `Bearer ${credential(s)}`] : [s.name!.toLowerCase(), credential(s)!])),
  );
}
