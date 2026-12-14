import { CustodianApi } from './generated/custodian-api.js';

export type * from './generated/custodian-api.js';
export type { CallOptions } from '../runtime.js';
export { PortalApiError } from '../errors.js';

export type CustodianApiClientOptions = {
  /** Your Portal API Key. */
  apiKey: string;
  /** Defaults to production, `https://api.portalhq.io/api/v3`. */
  baseUrl?: string;
  /** Milliseconds per attempt before a call fails with a `TimeoutError`. Defaults to 60 seconds. */
  timeout?: number;
  /** Retries for a GET that fails with 429, 5xx or a network error. Defaults to 2; `0` turns them off. */
  maxRetries?: number;
  /** Replaces the global `fetch`, for proxies, instrumentation or tests. */
  fetch?: typeof fetch;
  /**
   * The client refuses to start in a browser, where your Portal API Key would be visible to anyone. Set this only for
   * browser-like test environments (jsdom) or tools that never reach end users.
   */
  dangerouslyAllowBrowser?: boolean;
};

/** Every Custodian API operation, as one method each. */
export type CustodianApiClient = CustodianApi;

/** Creates a Custodian API client that authenticates with your Portal API Key. */
export function createCustodianApiClient(options: CustodianApiClientOptions): CustodianApiClient {
  const { dangerouslyAllowBrowser, ...config } = options ?? {};
  if (!config.apiKey) throw new TypeError('createCustodianApiClient: `apiKey` is required');
  if (!dangerouslyAllowBrowser && isBrowser()) {
    throw new Error(
      'createCustodianApiClient: refusing to run in a browser, where your Portal API Key would be exposed. Call the Custodian API from your server. For browser-like test environments, pass `dangerouslyAllowBrowser: true`.',
    );
  }
  return new CustodianApi(config);
}

// A page has `window` and `document`; a browser Web Worker has neither but defines `importScripts`, which Node, Bun,
// Deno and Cloudflare Workers never do.
const isBrowser = () =>
  (typeof window !== 'undefined' && typeof document !== 'undefined') ||
  typeof (globalThis as { importScripts?: unknown }).importScripts === 'function';
