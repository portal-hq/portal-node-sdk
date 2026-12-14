import { describe, expect, it } from 'vitest';
import { PortalApiError } from '@portal-hq/server';
import { createCustodianApiClient, PortalApiError as PortalApiErrorFromEntryPoint } from '@portal-hq/server/custodian-api';
import { fakeFetch, json, text } from './fake-fetch.js';

const apiKey = 'portal-api-key-secret-123';

async function failingCall(reply: Response): Promise<PortalApiError> {
  const { fetch } = fakeFetch(reply);
  const error = await createCustodianApiClient({ apiKey, fetch })
    .createClient({ isAccountAbstracted: true })
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PortalApiError);
  return error as PortalApiError;
}

describe('PortalApiError', () => {
  it('is the same class from the root and the Custodian API entry point', () => {
    expect(PortalApiErrorFromEntryPoint).toBe(PortalApiError);
  });

  it("carries the Custodian API's JSON error: message, error ID as code, details and trace ID", async () => {
    const error = await failingCall(
      json(
        { error: 'Rebuild requested too soon', id: 'CCTP_REBUILD_TOO_SOON', details: { retryAfterSeconds: 30 } },
        { status: 409, headers: { 'X-Trace-Id': 'trace-abc' } },
      ),
    );

    expect(error).toMatchObject({
      name: 'PortalApiError',
      status: 409,
      code: 'CCTP_REBUILD_TOO_SOON',
      message: 'Rebuild requested too soon',
      details: { retryAfterSeconds: 30 },
      requestId: 'trace-abc',
    });
    expect(error).toBeInstanceOf(Error);
  });

  it("uses the Custodian API's 401 code when the error has no ID", async () => {
    const error = await failingCall(json({ error: 'Unauthorized: session expired', code: 'SESSION_EXPIRED' }, { status: 401 }));

    expect(error).toMatchObject({ status: 401, code: 'SESSION_EXPIRED', message: 'Unauthorized: session expired', requestId: undefined });
  });

  it("carries the Enclave MPC API's plain-text 401 as the message", async () => {
    const error = await failingCall(text('Authorization header format is invalid', { status: 401 }));

    expect(error).toMatchObject({ status: 401, code: undefined, message: 'Authorization header format is invalid', details: undefined });
  });

  it("carries the Enclave MPC API's JSON error and its request ID", async () => {
    const error = await failingCall(
      json({ id: 'IDEMPOTENCY_KEY_REUSED', message: 'Key reused with a different body', code: 422 }, { status: 422, headers: { 'X-Portal-Request-Id': 'req-9' } }),
    );

    expect(error).toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED', message: 'Key reused with a different body', requestId: 'req-9' });
  });

  it("unwraps the Enclave MPC API's legacy error envelope", async () => {
    const error = await failingCall(json({ data: '', error: { id: 'OPERATION_IN_FLIGHT', message: 'Already running', code: 409 } }, { status: 409 }));

    expect(error).toMatchObject({ status: 409, code: 'OPERATION_IN_FLIGHT', message: 'Already running' });
  });

  it('falls back to the status when the body is empty', async () => {
    const error = await failingCall(new Response(null, { status: 404 }));

    expect(error).toMatchObject({ status: 404, code: undefined, message: 'Portal API request failed with status 404' });
  });

  it('shortens a long non-JSON body, such as a proxy error page', async () => {
    const page = `<html><body>${'Bad gateway. '.repeat(200)}</body></html>`;

    const error = await failingCall(new Response(page, { status: 502, headers: { 'content-type': 'text/html' } }));

    expect(error.message.length).toBeLessThanOrEqual(500);
    expect(error.message.startsWith('<html><body>Bad gateway.')).toBe(true);
  });

  it('never contains the API key or the request body', async () => {
    const { fetch } = fakeFetch(json({ error: 'Invalid URL' }, { status: 400 }));
    const error = (await createCustodianApiClient({ apiKey, fetch })
      .integrations.due.createWebhookEndpoint({ url: 'https://example.com', description: 'body-secret-456' })
      .catch((e: unknown) => e)) as PortalApiError;

    const everything = [String(error), error.stack, JSON.stringify(error), JSON.stringify(Object.entries(error))].join('\n');
    expect(everything).not.toContain('portal-api-key-secret-123');
    expect(everything).not.toContain('body-secret-456');
    expect(Object.keys(error).sort()).toEqual(['code', 'details', 'requestId', 'status']);
  });
});
