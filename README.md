# @portal-hq/server

Server-side SDK for [Portal](https://www.portalhq.io)'s APIs, for backends on Node 22+, Bun, Deno and Cloudflare Workers.

This release covers the [Custodian API](https://docs.portalhq.io): create and manage clients, build transactions, manage gas sponsorship, webhooks and audit events. The Enclave MPC API and Client API follow in later releases.

The SDK holds your Portal API Key, so run it on your server only. It refuses to start in a browser, including in a Web Worker.

## Install

```sh
npm install @portal-hq/server
```

## Quickstart

```ts
import { createCustodianApiClient } from '@portal-hq/server/custodian-api';

const custodian = createCustodianApiClient({ apiKey: process.env.PORTAL_API_KEY! });

// Create a client for one of your users. Keep its Client API Key on your server.
const { id, clientApiKey } = await custodian.createClient();

// Every operation takes one object with its path, query and body fields.
const client = await custodian.getClient({ clientId: id! });
const page = await custodian.listClients({ take: 50 });
// `chain` autocompletes, and the result's type follows it: here an EVM transaction, so `tx.transaction.to` is typed.
const tx = await custodian.buildTransaction({ clientId: id!, chain: 'eip155:11155111', to: '0x…', token: 'NATIVE', amount: '0.01' });

// Partner integrations are grouped by partner.
await custodian.integrations.due.createWebhookEndpoint({ url: 'https://example.com/due', idempotencyKey: crypto.randomUUID() });
```

Request and response types are exported by name, for example `CreateClientResponse` or `BuildTransactionParams`.

## Options

```ts
const custodian = createCustodianApiClient({
  apiKey,
  baseUrl: 'https://api.portalhq.io/api/v3', // the default
  timeout: 60_000, // milliseconds per attempt; the default
  maxRetries: 2, // retries for reads; the default, and 0 turns them off
  fetch: myFetch, // replaces the global fetch, for proxies, instrumentation or tests
  dangerouslyAllowBrowser: false, // set to true only for browser-like test environments such as jsdom
});

// Per call: an AbortSignal, a timeout, retries and extra headers.
await custodian.getClient({ clientId }, { signal: AbortSignal.timeout(5_000), timeout: 10_000, maxRetries: 0, headers: { 'x-my-header': '1' } });
```

## Errors

Every HTTP error response throws a `PortalApiError`:

```ts
import { PortalApiError } from '@portal-hq/server';

try {
  await custodian.getClient({ clientId });
} catch (error) {
  if (error instanceof PortalApiError) {
    error.status; // 404
    error.code; // a stable identifier to branch on, when the API sends one
    error.message; // the API's message
    error.details; // extra detail, when the API sends it
    error.requestId; // give this to Portal support
  }
  throw error;
}
```

Errors never contain your API key or request bodies, so they're safe to log.

Timeouts and aborts are not `PortalApiError`s: they reject with the platform's `DOMException`, named `TimeoutError` or `AbortError`.

## Retries

Reads (`GET`) are retried up to twice (or `maxRetries` times) on 429 and 5xx responses and on network errors such as a reset connection, with backoff, waiting as long as a `Retry-After` header asks (up to a minute). Timeouts and aborts are not retried. Calls that change state are never retried, so nothing is sent twice unless you send it. Where an operation accepts an `idempotencyKey`, pass one to make your own retries safe.

## Runtimes

The SDK uses only `fetch` and other web-standard APIs, so the same package runs on Node 22 and later, Bun, Deno and Cloudflare Workers. CI runs it on each of them.

## Reference

The full API reference is at <https://portal-hq.github.io/portal-node-sdk/>.

## License

MIT
