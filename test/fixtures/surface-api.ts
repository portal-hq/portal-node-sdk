// A small client shaped like the generated ones, for the surface walker tests.
export interface components {
  schemas: {
    Evm: { transaction: { to: string }; metadata: { amount: string; tokenSymbol?: string } };
    Bitcoin: { transaction: { rawTxHex: string }; metadata: { amount?: string } };
  };
}

export class FixtureApi {
  readonly build = (req: { chain: string } & ({ amount: string } | { rawAmount: string })): Promise<components['schemas']['Evm'] | components['schemas']['Bitcoin']> =>
    Promise.resolve(req as never);

  hidden(req: { id: string }): Promise<{ id: string }> {
    return Promise.resolve(req);
  }
}
