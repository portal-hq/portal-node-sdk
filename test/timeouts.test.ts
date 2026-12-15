import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalApiError } from '@portal-hq/server';
import { createCustodianApiClient } from '@portal-hq/server/custodian-api';
import { fakeFetch, json, settle } from './fake-fetch.js';

const apiKey = 'portal-api-key';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('timeouts and aborts', () => {
  it('fails a call with a TimeoutError after 60 seconds by default', async () => {
    const { fetch } = fakeFetch('hang');
    const call = settle(createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' }));

    await vi.advanceTimersByTimeAsync(59_999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);

    const { error } = await call;
    expect(error).toBeInstanceOf(DOMException);
    expect(error.name).toBe('TimeoutError');
    expect(error).not.toBeInstanceOf(PortalApiError);
  });

  it("uses the client's timeout", async () => {
    const { fetch } = fakeFetch('hang');
    const call = settle(createCustodianApiClient({ apiKey, fetch, timeout: 1_000 }).createClient());

    await vi.advanceTimersByTimeAsync(1_000);

    expect((await call).error.name).toBe('TimeoutError');
  });

  it("lets a call's timeout override the client's", async () => {
    const { fetch } = fakeFetch('hang');
    const call = settle(createCustodianApiClient({ apiKey, fetch, timeout: 60_000 }).createClient({}, { timeout: 200 }));

    await vi.advanceTimersByTimeAsync(200);

    expect((await call).error.name).toBe('TimeoutError');
  });

  it("rejects with the caller's abort reason when the caller aborts", async () => {
    const { fetch } = fakeFetch('hang');
    const controller = new AbortController();
    const call = settle(createCustodianApiClient({ apiKey, fetch }).createClient({}, { signal: controller.signal }));

    controller.abort();

    const { error } = await call;
    expect(error.name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start a call whose signal is already aborted', async () => {
    const { fetch, requests } = fakeFetch(json({}));

    const { error } = await settle(createCustodianApiClient({ apiKey, fetch }).createClient({}, { signal: AbortSignal.abort() }));

    expect(error.name).toBe('AbortError');
    expect(requests).toHaveLength(0);
  });

  it('leaves no timer behind after a call completes', async () => {
    const { fetch } = fakeFetch(json({ id: 'c1' }));

    await createCustodianApiClient({ apiKey, fetch }).getClient({ clientId: 'c1' });

    expect(vi.getTimerCount()).toBe(0);
  });
});
