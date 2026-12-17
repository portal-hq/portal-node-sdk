import {
  CustodianApi,
  type BitcoinTransactionResult,
  type BuildTransactionParams,
  type BuildTransactionResult,
  type Chain,
  type ChainIds,
  type Eip155TransactionResult,
  type GetTokenDelegationsParams,
  type GetTokenDelegationsResult,
  type SolanaTransactionResult,
  type StellarTransactionResult,
  type TronTransactionResult,
} from './generated/custodian-api.js';
import type { CallOptions } from '../runtime.js';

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
export type CustodianApiClient = Omit<CustodianApi, 'buildTransaction' | 'getTokenDelegations'> & {
  /**
   * Builds an unsigned transaction. The result's shape follows the chain family of `chain`; for a chain the SDK
   * doesn't know, it can be any of them.
   */
  buildTransaction<C extends Chain>(req: BuildTransactionParams & { chain: C }, opts?: CallOptions): Promise<BuildTransactionResultFor<C>>;
  /**
   * Gets a token's delegation status. `delegateAddress` is required on EVM (eip155) chains, where the API answers 400
   * without it, and optional on Solana.
   */
  getTokenDelegations<C extends Chain>(req: GetTokenDelegationsParamsFor<C>, opts?: CallOptions): Promise<GetTokenDelegationsResult>;
};

// The transaction `buildTransaction` returns for each chain family (the CAIP-2 namespace).
type BuildTransactionResults = {
  eip155: Eip155TransactionResult;
  solana: SolanaTransactionResult;
  bip122: BitcoinTransactionResult;
  tron: TronTransactionResult;
  stellar: StellarTransactionResult;
};
type NamespaceOf<C> = (C extends keyof ChainIds ? ChainIds[C] : C) extends `${infer N}:${string}` ? N : never;

/** What `buildTransaction` returns for `chain` C: one chain family's shape, or every shape for a chain the SDK doesn't know. */
export type BuildTransactionResultFor<C extends Chain> = string extends C
  ? BuildTransactionResult
  : [NamespaceOf<C>] extends [never]
    ? BuildTransactionResult
    : [NamespaceOf<C>] extends [keyof BuildTransactionResults]
      ? BuildTransactionResults[NamespaceOf<C>]
      : BuildTransactionResult;

/**
 * `getTokenDelegations`' request for `chain` C: `delegateAddress` is required when C is an EVM (eip155) chain. A union
 * of chains gives one request per chain, so a chain that may be EVM needs it too.
 */
export type GetTokenDelegationsParamsFor<C extends Chain> = string extends C
  ? GetTokenDelegationsParams & { chain: C }
  : C extends unknown
    ? GetTokenDelegationsParams & { chain: C } & ([NamespaceOf<C>] extends [never]
        ? unknown
        : [NamespaceOf<C>] extends ['eip155']
          ? { delegateAddress: string }
          : unknown)
    : never;

/** Creates a Custodian API client that authenticates with your Portal API Key. */
export function createCustodianApiClient(options: CustodianApiClientOptions): CustodianApiClient {
  const { dangerouslyAllowBrowser, ...config } = options ?? {};
  if (!config.apiKey) throw new TypeError('createCustodianApiClient: `apiKey` is required');
  if (!dangerouslyAllowBrowser && isBrowser()) {
    throw new Error(
      'createCustodianApiClient: refusing to run in a browser, where your Portal API Key would be exposed. Call the Custodian API from your server. For browser-like test environments, pass `dangerouslyAllowBrowser: true`.',
    );
  }
  return new CustodianApi(config) as CustodianApiClient;
}

// A page has `window` and `document`; a browser Web Worker has neither but defines `importScripts`, which Node, Bun,
// Deno and Cloudflare Workers never do.
const isBrowser = () =>
  (typeof window !== 'undefined' && typeof document !== 'undefined') ||
  typeof (globalThis as { importScripts?: unknown }).importScripts === 'function';
