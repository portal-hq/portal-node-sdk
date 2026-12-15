// A small entry point like the hand-written ones, for the surface walker tests.
import { FixtureApi } from './surface-api.js';

export type * from './generated/surface-types.js';

export type FixtureOptions = { apiKey: string; timeout?: number; signal?: AbortSignal };
export type FixtureClient = FixtureApi;

export class FixtureError extends Error {
  readonly status: number = 0;
  readonly code: string | undefined = undefined;
}

export const version = '1.0.0';

export function createFixtureClient(options: FixtureOptions): FixtureClient {
  void options;
  return new FixtureApi();
}
