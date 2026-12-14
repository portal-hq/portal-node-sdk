import { describe, expect, it } from 'vitest';
import { compareSurface } from '../scripts/surface-compare.mjs';

// Snapshot lines as scripts/surface.mjs writes them: methods, then one line per request and response field.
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

  it('breaks when a request argument that could be left out becomes required, but not the other way round', () => {
    expect(change(['custodian.listClients(req?)'], ['custodian.listClients(req)']).breaking).toEqual(['- custodian.listClients(req?)']);
    expect(change(['custodian.getClient(req)'], ['custodian.getClient(req?)']).breaking).toEqual([]);
  });
});
