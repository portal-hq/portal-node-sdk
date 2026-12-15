import { afterEach, beforeEach, expect } from 'vitest';

// Every test passes a fake `fetch` to the client. A call that reaches the global one fails the test, even if the
// test expected a rejection, so a request that skips the fake never reaches the network.
const realFetch = globalThis.fetch;
let strayCalls: string[] = [];

beforeEach(() => {
  strayCalls = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    strayCalls.push(String(input instanceof Request ? input.url : input));
    throw new Error('Tests must not call the global fetch; pass a fake `fetch` to the client.');
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  expect(strayCalls, 'requests that reached the global fetch').toEqual([]);
});
