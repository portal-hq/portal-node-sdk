import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { compareSurface } from '../scripts/surface-compare.mjs';
import { surfaceLines } from '../scripts/surface-walk.mjs';

// Surface lines as scripts/surface-walk.mjs produces them: methods, then one line per request and response field.
const base = [
  'custodian.getClient(req)',
  'custodian.getClient req.clientId: string',
  'custodian.getClient res.id?: string',
  'custodian.getClient res.ejectedAt?: null | string',
  'custodian.updateCapability(req)',
  'custodian.updateCapability req.clientId: string',
  'custodian.updateCapability req.disabled: boolean',
  'custodian.updateCapability req.meta?.source?: string',
  'custodian.listClients(req?)',
  'custodian.listClients req.take?: number',
  'export type Client',
];
const change = (remove: string[], add: string[]) => compareSurface(base, [...base.filter((l) => !remove.includes(l)), ...add].sort());

describe('compareSurface', () => {
  it("breaks when a method loses its options parameter", () => {
    const withOpts = [...base, 'custodian.getClient opts?: CallOptions'].sort();

    expect(compareSurface(withOpts, base).breaking).toEqual(['- custodian.getClient opts?: CallOptions']);
  });

  it('finds nothing when the surface is unchanged', () => {
    expect(compareSurface(base, base)).toEqual({ breaking: [], additive: [] });
  });

  it('breaks on a removed response field, method or exported type', () => {
    const { breaking } = change(['custodian.getClient res.ejectedAt?: null | string', 'export type Client'], []);

    expect(breaking).toEqual(['- custodian.getClient res.ejectedAt?: null | string', '- export type Client']);
  });

  it('breaks on a field whose type changed', () => {
    const { breaking } = change(['custodian.getClient res.id?: string'], ['custodian.getClient res.id?: number']);

    expect(breaking).toEqual(['- custodian.getClient res.id?: string']);
  });

  it('breaks on a new required field in an existing request', () => {
    const { breaking } = change([], ['custodian.updateCapability req.memo: string']);

    expect(breaking).toEqual(['+ custodian.updateCapability req.memo: string  (new required request field)']);
  });

  it('breaks on a new required field inside an existing optional object', () => {
    const { breaking } = change([], ['custodian.updateCapability req.meta?.kind: string']);

    expect(breaking).toEqual(['+ custodian.updateCapability req.meta?.kind: string  (new required request field)']);
  });

  it('allows new optional request fields, including arrays and new optional objects with required fields inside', () => {
    const added = ['custodian.updateCapability req.label?: string', 'custodian.updateCapability req.tags?[]: string', 'custodian.updateCapability req.note?.text: string'];

    expect(change([], added)).toEqual({ breaking: [], additive: [...added].sort() });
  });

  it('allows a new operation, required fields and all', () => {
    const added = ['custodian.addLabel(req)', 'custodian.addLabel req.clientId: string', 'custodian.addLabel req.label: string', 'custodian.addLabel res.ok?: boolean'];

    expect(change([], added)).toEqual({ breaking: [], additive: [...added].sort() });
  });

  it('allows a request field to become optional, but not required', () => {
    expect(change(['custodian.updateCapability req.disabled: boolean'], ['custodian.updateCapability req.disabled?: boolean']).breaking).toEqual([]);
    expect(change(['custodian.listClients req.take?: number'], ['custodian.listClients req.take: number']).breaking).toEqual([
      '- custodian.listClients req.take?: number',
    ]);
  });

  it('allows a response field to become required, but not optional', () => {
    expect(change(['custodian.getClient res.id?: string'], ['custodian.getClient res.id: string']).breaking).toEqual([]);
    expect(change(['custodian.getClient req.clientId: string'], ['custodian.getClient req.clientId?: string']).breaking).toEqual([]);
    const { breaking } = compareSurface(['custodian.getClient res.id: string'], ['custodian.getClient res.id?: string']);
    expect(breaking).toEqual(['- custodian.getClient res.id: string']);
  });

  it('allows a response object to become required, with its fields unchanged, but not optional', () => {
    const optional = ['custodian.getClient res.metadata?.amount?: string', 'custodian.getClient res.metadata?.chain: string'];
    const required = ['custodian.getClient res.metadata.amount?: string', 'custodian.getClient res.metadata.chain: string'];

    expect(compareSurface(optional, required)).toEqual({ breaking: [], additive: required });
    expect(compareSurface(required, optional).breaking).toEqual(required.map((l) => `- ${l}`));
  });

  it('breaks when a request object becomes required, but not when it becomes optional', () => {
    const optional = ['custodian.updateCapability req.meta?.source?: string'];
    const required = ['custodian.updateCapability req.meta.source?: string'];

    expect(compareSurface(optional, required).breaking).toEqual(['- custodian.updateCapability req.meta?.source?: string']);
    expect(compareSurface(required, optional).breaking).toEqual([]);
  });

  it('breaks when a response object becomes required but a field inside it becomes optional', () => {
    const { breaking } = compareSurface(['custodian.getClient res.metadata?.chain: string'], ['custodian.getClient res.metadata.chain?: string']);

    expect(breaking).toEqual(['- custodian.getClient res.metadata?.chain: string']);
  });

  it('breaks on a new required field in an existing request object that also became optional', () => {
    const { breaking } = compareSurface(
      ['custodian.updateCapability req.meta.source?: string'],
      ['custodian.updateCapability req.meta?.kind: string', 'custodian.updateCapability req.meta?.source?: string'],
    );

    expect(breaking).toEqual(['+ custodian.updateCapability req.meta?.kind: string  (new required request field)']);
  });

  it('allows a request to become a union when one member is exactly the old request', () => {
    const before = ['custodian.send req.amount: string', 'custodian.send req.memo?: string', 'custodian.send req.to: string'];
    const after = [
      'custodian.send req<amount,memo,to>.amount: string',
      'custodian.send req<amount,memo,to>.memo?: string',
      'custodian.send req<amount,memo,to>.to: string',
      'custodian.send req<memo,rawAmount,to>.memo?: string',
      'custodian.send req<memo,rawAmount,to>.rawAmount: string',
      'custodian.send req<memo,rawAmount,to>.to: string',
    ];

    expect(compareSurface(before, after)).toEqual({ breaking: [], additive: after });
  });

  it('allows a request to become a union while one of its fields widens', () => {
    const before = ['custodian.send req.amount: string', 'custodian.send req.chain: string'];
    const after = [
      'custodian.send req<amount,chain>.amount: string',
      'custodian.send req<amount,chain>.chain: "base" | string & {}',
      'custodian.send req<chain,rawAmount>.chain: "base" | string & {}',
      'custodian.send req<chain,rawAmount>.rawAmount: string',
    ];

    expect(compareSurface(before, after).breaking).toEqual([]);
  });

  it('breaks when a request becomes a union whose members all differ from the old request', () => {
    const before = ['custodian.send req.amount: string', 'custodian.send req.to: string'];
    const after = ['custodian.send req<amount,fee,to>.amount: string', 'custodian.send req<amount,fee,to>.fee: string', 'custodian.send req<amount,fee,to>.to: string'];

    expect(compareSurface(before, after).breaking).toEqual(['- custodian.send req.amount: string', '- custodian.send req.to: string']);
  });

  it('breaks when a response becomes a union, even with the old response as a member', () => {
    const { breaking } = compareSurface(['custodian.get res.id: string'], ['custodian.get res<id>.id: string', 'custodian.get res<url>.url: string']);

    expect(breaking).toEqual(['- custodian.get res.id: string']);
  });

  it('allows a request type to widen, such as a string becoming known values plus any string', () => {
    const chain = (type: string) => [`custodian.getAssets req.chain: ${type}`];

    expect(compareSurface(chain('string'), chain('"base" | "ethereum" | string & {}')).breaking).toEqual([]);
    expect(compareSurface(chain('"base" | string & {}'), chain('"base" | "ethereum" | string & {}')).breaking).toEqual([]);
    expect(compareSurface(chain('"base" | "ethereum"'), chain('"base" | "ethereum" | "solana"')).breaking).toEqual([]);
  });

  it('breaks when a request type narrows', () => {
    const chain = (type: string) => [`custodian.getAssets req.chain: ${type}`];

    expect(compareSurface(chain('string'), chain('"base" | "ethereum"')).breaking).toEqual(['- custodian.getAssets req.chain: string']);
    expect(compareSurface(chain('"base" | "ethereum"'), chain('"base"')).breaking).toEqual(['- custodian.getAssets req.chain: "base" | "ethereum"']);
  });

  it('allows a response type to narrow, but not to widen', () => {
    const status = (type: string) => [`custodian.getClient res.status: ${type}`];

    expect(compareSurface(status('"active" | "ejected"'), status('"active"')).breaking).toEqual([]);
    expect(compareSurface(status('"active"'), status('"active" | "ejected"')).breaking).toEqual(['- custodian.getClient res.status: "active"']);
    expect(compareSurface(status('string'), status('null | string')).breaking).toEqual(['- custodian.getClient res.status: string']);
  });

  it('breaks when a request argument that could be left out becomes required, but not the other way round', () => {
    expect(change(['custodian.listClients(req?)'], ['custodian.listClients(req)']).breaking).toEqual(['- custodian.listClients(req?)']);
    expect(change(['custodian.getClient(req)'], ['custodian.getClient(req?)']).breaking).toEqual([]);
  });

  it('breaks when a response union gains a member, even one with the same fields as the others', () => {
    const old = ['custodian.build res<Bitcoin>.transaction.rawTxHex: string', 'custodian.build res<Evm>.transaction.to: string'];
    const { breaking } = compareSurface(old, [...old, 'custodian.build res<Tron>.transaction.id: string'].sort());

    expect(breaking).toEqual(['+ custodian.build res<Tron>  (new member of a response union)']);
  });

  it('breaks when a request union loses a member', () => {
    const old = ['custodian.build req<amount,chain>.amount: string', 'custodian.build req<chain,rawAmount>.rawAmount: string'];
    const { breaking } = compareSurface(old, [old[0]!]);

    expect(breaking).toEqual(['- custodian.build req<chain,rawAmount>.rawAmount: string']);
  });

  it('breaks on a buildTransaction result that goes from three chain families to five', () => {
    const family = (name: string, field: string) => `custodian.buildTransaction res<${name}>.transaction.${field}: string`;
    const three = [family('BitcoinTransactionResult', 'rawTxHex'), family('Eip155TransactionResult', 'to'), family('SolanaTransactionResult', 'serialized')];
    const five = [...three, family('StellarTransactionResult', 'xdr'), family('TronTransactionResult', 'id')].sort();

    expect(compareSurface(three, five).breaking).toEqual([
      '+ custodian.buildTransaction res<StellarTransactionResult>  (new member of a response union)',
      '+ custodian.buildTransaction res<TronTransactionResult>  (new member of a response union)',
    ]);
  });
});

// Runs the TypeScript compiler, which takes seconds with coverage on CI.
describe('surfaceLines', { timeout: 30_000 }, () => {
  const lines = surfaceLines(fileURLToPath(new URL('./fixtures/surface-api.ts', import.meta.url)), 'custodian');

  it('branches a response union by schema, so fields with the same name stay apart', () => {
    expect(lines).toEqual(
      expect.arrayContaining([
        'custodian.build res<Bitcoin>.metadata.amount?: string',
        'custodian.build res<Evm>.metadata.amount: string',
        'custodian.build res<Evm>.metadata.tokenSymbol?: string',
        'custodian.build res<Evm>.transaction.to: string',
      ]),
    );
  });

  it('branches an unnamed request union by its field names', () => {
    expect(lines).toEqual(expect.arrayContaining(['custodian.build req<amount,chain>.amount: string', 'custodian.build req<chain,rawAmount>.rawAmount: string']));
  });

  describe('with entry points', () => {
    const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
    const entry = surfaceLines(fixture('surface-api.ts'), 'custodian', { fixture: fixture('surface-entry.ts') });

    it('records hand-written options as request fields, errors and constants as response fields', () => {
      expect(entry).toEqual(
        expect.arrayContaining([
          'fixture:createFixtureClient(req)',
          'fixture:createFixtureClient req.apiKey: string',
          'fixture:createFixtureClient req.timeout?: number',
          'fixture:createFixtureClient res: FixtureClient',
          'fixture:FixtureOptions req.apiKey: string',
          'fixture:FixtureError res.status: number',
          'fixture:version res: string',
          'export type fixture:FixtureClient',
        ]),
      );
    });

    it('records platform types such as AbortSignal by name, not by their members', () => {
      expect(entry).toContain('fixture:FixtureOptions req.signal?: AbortSignal');
      expect(entry.filter((l) => l.includes('req.signal?.'))).toEqual([]);
    });

    it('keeps undefined in the type of a field that is always present', () => {
      expect(entry).toContain('fixture:FixtureError res.code: string | undefined');
    });

    it("records each method's options parameter by its type, and nothing for a method without one", () => {
      const lines = surfaceLines(fixture('surface-api.ts'), 'custodian');

      expect(lines).toContain('custodian.list opts?: FixtureCallOptions');
      expect(lines.filter((l) => l.startsWith('custodian.hidden opts'))).toEqual([]);
    });

    it('walks the client type the factory returns, so a method it leaves out is gone', () => {
      expect(surfaceLines(fixture('surface-api.ts'), 'custodian')).toContain('custodian.hidden(req)');
      expect(entry.filter((l) => l.startsWith('custodian.hidden'))).toEqual([]);
    });

    it("walks a generic method with its type parameter at the constraint", () => {
      expect(entry).toEqual(
        expect.arrayContaining(['custodian.build(req)', 'custodian.build req.family: "bitcoin" | "evm"', 'custodian.build res<Bitcoin>.transaction.rawTxHex: string']),
      );
      expect(entry.filter((l) => l.startsWith('custodian.build req.chain'))).toEqual([]);
    });

    it('records what a generic alias resolves to for each literal its parameter allows', () => {
      expect(entry).toEqual(expect.arrayContaining(['fixture:ResultFor<"bitcoin"> res: Bitcoin', 'fixture:ResultFor<"evm"> res: Evm', 'export type fixture:ResultFor']));
    });

    it('leaves generated types to the client walk', () => {
      expect(entry.filter((l) => l.startsWith('fixture:') || l.startsWith('export type fixture:')).join('\n')).not.toContain('GeneratedThing');
    });
  });
});
