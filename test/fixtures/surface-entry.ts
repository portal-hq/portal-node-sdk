// A small entry point like the hand-written ones, for the surface walker tests.
import { FixtureApi, type components } from './surface-api.js';

export type * from './generated/surface-types.js';

export type FixtureOptions = { apiKey: string; timeout?: number; signal?: AbortSignal };
type Results = { evm: components['schemas']['Evm']; bitcoin: components['schemas']['Bitcoin'] };
export type ResultFor<F extends 'evm' | 'bitcoin'> = Results[F];

// Like the real client: a method left out of the generated class, and one narrowed by a type parameter.
export type FixtureClient = Omit<FixtureApi, 'build' | 'hidden'> & {
  build<F extends 'evm' | 'bitcoin'>(req: { family: F }): Promise<ResultFor<F>>;
};

export class FixtureError extends Error {
  readonly status: number = 0;
  readonly code: string | undefined = undefined;
}

export const version = '1.0.0';

export function createFixtureClient(options: FixtureOptions): FixtureClient {
  void options;
  return new FixtureApi() as unknown as FixtureClient;
}
