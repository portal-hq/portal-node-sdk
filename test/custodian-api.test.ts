import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createCustodianApiClient, type BuildTransactionParams, type Chain, type GetAssetsParams } from '@portal-hq/node/custodian-api';
import { version } from '@portal-hq/node';
import { fakeFetch, json } from './fake-fetch.js';

const apiKey = 'portal-api-key-123';

describe('createCustodianApiClient', () => {
  it('sends the Portal API Key and the SDK User-Agent to the production Custodian API', async () => {
    const { fetch, requests } = fakeFetch(json({ id: 'client-1' }));
    const custodian = createCustodianApiClient({ apiKey, fetch });

    const client = await custodian.getClient({ clientId: 'client-1' });

    expect(client).toEqual({ id: 'client-1' });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.portalhq.io/api/v3/custodians/me/clients/client-1',
      headers: { authorization: `Bearer ${apiKey}`, 'user-agent': `portal-node-sdk/${version}` },
    });
  });

  it('calls the base URL it is given, with or without a trailing slash', async () => {
    const { fetch, requests } = fakeFetch(json({}), json({}));

    await createCustodianApiClient({ apiKey, fetch, baseUrl: 'http://localhost:3000/api/v3' }).getClient({ clientId: 'c1' });
    await createCustodianApiClient({ apiKey, fetch, baseUrl: 'http://localhost:3000/api/v3/' }).getClient({ clientId: 'c1' });

    expect(requests.map((r) => r.url)).toEqual([
      'http://localhost:3000/api/v3/custodians/me/clients/c1',
      'http://localhost:3000/api/v3/custodians/me/clients/c1',
    ]);
  });

  it('encodes path parameters', async () => {
    const { fetch, requests } = fakeFetch(json({}));

    await createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'a/b?c' });

    expect(requests[0]?.url).toBe('https://api.portalhq.io/api/v3/custodians/me/clients/a%2Fb%3Fc');
  });

  it('sends query fields in the query string and leaves out the ones not given', async () => {
    const { fetch, requests } = fakeFetch(json({ results: [] }));

    await createCustodianApiClient({ apiKey, fetch }).listAuditEvents({ take: 10, cursor: 'next-page', userIds: undefined });

    expect(requests[0]?.url).toBe('https://api.portalhq.io/api/v3/custodians/me/audit-events?take=10&cursor=next-page');
    expect(requests[0]?.body).toBeUndefined();
  });

  it('lets a request with nothing required be called without arguments', async () => {
    const { fetch, requests } = fakeFetch(json({ results: [] }));

    await createCustodianApiClient({ apiKey, fetch }).listClients();

    expect(requests[0]?.url).toBe('https://api.portalhq.io/api/v3/custodians/me/clients');
  });

  it('sends body fields as JSON, apart from path fields', async () => {
    const { fetch, requests } = fakeFetch(json({}));

    await createCustodianApiClient({ apiKey, fetch }).updateClientCapability({ clientId: 'c1', capability: 'SIGN', disabled: true });

    expect(requests[0]).toMatchObject({
      method: 'PATCH',
      url: 'https://api.portalhq.io/api/v3/custodians/me/clients/c1/capabilities',
      headers: { 'content-type': 'application/json' },
      body: { capability: 'SIGN', disabled: true },
    });
  });

  it('sends an idempotency key as the Idempotency-Key header, not in the body', async () => {
    const { fetch, requests } = fakeFetch(json({ id: 'we-1' }));

    await createCustodianApiClient({ apiKey, fetch }).integrations.due.createWebhookEndpoint({ url: 'https://example.com/hook', idempotencyKey: 'key-1' });

    expect(requests[0]?.headers['idempotency-key']).toBe('key-1');
    expect(requests[0]?.body).toEqual({ url: 'https://example.com/hook' });
  });

  it('adds per-call headers', async () => {
    const { fetch, requests } = fakeFetch(json({}));

    await createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }, { headers: { 'X-Portal-Request-Id': 'req-1' } });

    expect(requests[0]?.headers['x-portal-request-id']).toBe('req-1');
    expect(requests[0]?.headers.authorization).toBe(`Bearer ${apiKey}`);
  });

  it('returns undefined for an empty response', async () => {
    const { fetch } = fakeFetch(new Response(null, { status: 204 }));

    const result = await createCustodianApiClient({ apiKey, fetch }).retryAlertWebhookDeliveryEvent({ alertWebhookId: 'w1', deliveryEventId: 'd1' });

    expect(result).toBeUndefined();
  });

  it('types chain as the documented chains, friendly names and CAIP-2 IDs, while still accepting any string', () => {
    expectTypeOf<Extract<Chain, 'ethereum'>>().toEqualTypeOf<'ethereum'>();
    expectTypeOf<Extract<Chain, 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'>>().toEqualTypeOf<'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'>();
    expectTypeOf<'a-chain-added-later'>().toExtend<Chain>();
    expectTypeOf<GetAssetsParams['chain']>().toEqualTypeOf<Chain>();
    expectTypeOf<BuildTransactionParams['chain']>().toEqualTypeOf<Chain>();
  });

  it('refuses to start in a browser, where the API key would be exposed', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {});

    expect(() => createCustodianApiClient({ apiKey })).toThrow(/server/);
  });

  it('refuses to start in a browser Web Worker, which has no window or document', () => {
    vi.stubGlobal('importScripts', () => {});

    expect(() => createCustodianApiClient({ apiKey })).toThrow(/server/);
  });

  it('starts in a browser-like environment when dangerouslyAllowBrowser is set', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {});
    const { fetch } = fakeFetch(json({ id: 'c1' }));

    const custodian = createCustodianApiClient({ apiKey, fetch, dangerouslyAllowBrowser: true });

    expect(await custodian.getClient({ clientId: 'c1' })).toEqual({ id: 'c1' });
  });

  it('refuses to start without an API key', () => {
    expect(() => createCustodianApiClient({ apiKey: '' })).toThrow(TypeError);
  });
});
