// The calls every runtime makes against the mock server in smoke/run.mjs, through the installed package and the
// runtime's own fetch.
import { PortalApiError } from '@portal-hq/server';
import { createCustodianApiClient } from '@portal-hq/server/custodian-api';

export async function scenario(baseUrl) {
  const custodian = createCustodianApiClient({ apiKey: 'smoke-api-key', baseUrl });

  // The server answers with the credential and User-Agent it received.
  const client = await custodian.getClient({ clientId: 'client-1' });
  check(client.id === 'client-1', `getClient returned ${JSON.stringify(client)}`);
  check(client.authorization === 'Bearer smoke-api-key', `server saw authorization ${client.authorization}`);
  check(/^portal-node-sdk\/\d+\.\d+\.\d+/.test(client.userAgent), `server saw user-agent ${client.userAgent}`);

  const error = await custodian.createClient().catch((e) => e);
  check(error instanceof PortalApiError, `createClient rejected with ${error}`);
  check(error.status === 401 && error.message === 'Authorization header is missing', `PortalApiError ${error.status} ${error.message}`);

  const timeout = await custodian.listClients({}, { timeout: 50 }).catch((e) => e);
  check(timeout?.name === 'TimeoutError', `slow call rejected with ${timeout?.name}: ${timeout}`);
}

function check(ok, message) {
  if (!ok) throw new Error(`smoke check failed: ${message}`);
}
