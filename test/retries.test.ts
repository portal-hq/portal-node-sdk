import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalApiError } from '@portal-hq/server';
import { createCustodianApiClient, type CustodianApiClient } from '@portal-hq/server/custodian-api';
import { fakeFetch, json, settle } from './fake-fetch.js';

const apiKey = 'portal-api-key';
const unavailable = () => json({ error: 'Service unavailable' }, { status: 503 });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('retries', () => {
  it('retries a GET after a 5xx, with backoff', async () => {
    const { fetch, requests } = fakeFetch(unavailable(), json({ id: 'c1' }));
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }));

    await vi.advanceTimersByTimeAsync(249);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(251);

    expect(requests).toHaveLength(2);
    expect(await call).toEqual({ value: { id: 'c1' } });
  });

  it('waits as long as a 429 response says in Retry-After seconds', async () => {
    const { fetch, requests } = fakeFetch(json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '3' } }), json([]));
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getGasSponsors());

    await vi.advanceTimersByTimeAsync(2_999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(requests).toHaveLength(2);
    expect(await call).toEqual({ value: [] });
  });

  it('waits until the date a Retry-After header gives', async () => {
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
    const { fetch, requests } = fakeFetch(
      json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': 'Mon, 14 Dec 2026 12:00:05 GMT' } }),
      json([]),
    );
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getGasSponsors());

    await vi.advanceTimersByTimeAsync(4_999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(requests).toHaveLength(2);
    await call;
  });

  it('gives up after three attempts and throws the last error', async () => {
    const { fetch, requests } = fakeFetch(unavailable(), unavailable(), json({ error: 'Bad gateway' }, { status: 502 }));
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }));

    await vi.advanceTimersByTimeAsync(1_500);

    const { error } = await call;
    expect(requests).toHaveLength(3);
    expect(error).toBeInstanceOf(PortalApiError);
    expect(error).toMatchObject({ status: 502, message: 'Bad gateway' });
  });

  it.each<[string, (c: CustodianApiClient) => Promise<unknown>]>([
    ['POST', (c) => c.createClient()],
    ['PATCH', (c) => c.updateClientCapability({ clientId: 'c1', capability: 'SIGN', disabled: true })],
    ['DELETE', (c) => c.deleteExternalAddress({ externalAddressId: 'a1' })],
  ])('never retries a %s', async (_method, call) => {
    const { fetch, requests } = fakeFetch(json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '1' } }));

    const { error } = await settle(call(createCustodianApiClient({ apiKey, fetch })));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(error.status).toBe(429);
    expect(requests).toHaveLength(1);
  });

  it('retries a GET when the connection fails', async () => {
    const { fetch, requests } = fakeFetch(() => {
      throw new TypeError('fetch failed');
    }, json({ id: 'c1' }));
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }));

    await vi.advanceTimersByTimeAsync(500);

    expect(requests).toHaveLength(2);
    expect(await call).toEqual({ value: { id: 'c1' } });
  });

  it('throws the network error once a GET runs out of retries', async () => {
    const reset = () => {
      throw new TypeError('fetch failed');
    };
    const { fetch, requests } = fakeFetch(reset, reset, reset);
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }));

    await vi.advanceTimersByTimeAsync(1_500);

    const { error } = await call;
    expect(requests).toHaveLength(3);
    expect(error).toBeInstanceOf(TypeError);
    expect(error.message).toBe('fetch failed');
  });

  it('never retries a POST whose connection fails', async () => {
    const { fetch, requests } = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });

    const { error } = await settle(createCustodianApiClient({ apiKey, fetch }).createClient());
    await vi.advanceTimersByTimeAsync(10_000);

    expect(error).toBeInstanceOf(TypeError);
    expect(requests).toHaveLength(1);
  });

  it("follows the client's maxRetries, where 0 turns retries off", async () => {
    const { fetch, requests } = fakeFetch(unavailable());

    const { error } = await settle(createCustodianApiClient({ apiKey, fetch, maxRetries: 0 }).getClient({ clientId: 'c1' }));

    expect(error.status).toBe(503);
    expect(requests).toHaveLength(1);
  });

  it("lets a call's maxRetries override the client's", async () => {
    const { fetch, requests } = fakeFetch(unavailable(), unavailable(), unavailable(), unavailable(), json({ id: 'c1' }));
    const call = settle(createCustodianApiClient({ apiKey, fetch, maxRetries: 0 }).getClient({ clientId: 'c1' }, { maxRetries: 4 }));

    await vi.advanceTimersByTimeAsync(500 + 1_000 + 2_000 + 4_000);

    expect(requests).toHaveLength(5);
    expect(await call).toEqual({ value: { id: 'c1' } });
  });

  it('does not retry a GET that fails with a 4xx other than 429', async () => {
    const { fetch, requests } = fakeFetch(json({ error: 'Not found' }, { status: 404 }));

    const { error } = await settle(createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }));

    expect(error.status).toBe(404);
    expect(requests).toHaveLength(1);
  });

  it('does not retry when Retry-After asks for more than a minute', async () => {
    const { fetch, requests } = fakeFetch(json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '120' } }));

    const { error } = await settle(createCustodianApiClient({ apiKey, fetch }).getGasSponsors());

    expect(error.status).toBe(429);
    expect(requests).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not retry a GET that timed out', async () => {
    const { fetch, requests } = fakeFetch('hang', json({}));
    const call = settle(createCustodianApiClient({ apiKey, fetch, timeout: 1_000 }).getClient({ clientId: 'c1' }));

    await vi.advanceTimersByTimeAsync(5_000);

    expect((await call).error.name).toBe('TimeoutError');
    expect(requests).toHaveLength(1);
  });

  it('stops waiting to retry when the caller aborts', async () => {
    const { fetch, requests } = fakeFetch(json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '30' } }), json({}));
    const controller = new AbortController();
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getGasSponsors({}, { signal: controller.signal }));

    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();

    expect((await call).error.name).toBe('AbortError');
    expect(requests).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
