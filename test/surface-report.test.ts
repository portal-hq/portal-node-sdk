import { describe, expect, it } from 'vitest';
import { MARKER, annotations, report } from '../scripts/surface-report.mjs';

// Results shaped like checkSurface's, for one API.
const result = (api: { breaking?: string[]; additive?: string[]; added?: boolean }, more: { bump?: string; ok?: boolean; accepted?: string[] } = {}) => ({
  base: '1df8642aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  package: '@acme/server',
  version: '0.1.0',
  apis: [{ api: 'demo-api', breaking: [], additive: [], added: false, ...api }],
  bump: undefined,
  accepted: ['minor', 'major'],
  ok: true,
  ...more,
});
const against = 'origin/main (1df8642)';
const removed = ['- demo.getThing res.name?: string'];

describe('report', () => {
  it('starts with the marker the comment step finds it by', () => {
    expect(report(result({}), { against }).startsWith(`${MARKER}\n`)).toBe(true);
  });

  it('says there are no API changes when nothing changed', () => {
    expect(report(result({}), { against })).toContain('✅ No API changes');
  });

  it('shows breaking changes in an open diff block and additive ones collapsed', () => {
    const text = report(result({ breaking: removed, additive: ['demo.getThing res.tags?[]: string'] }, { bump: 'minor', ok: true }), { against });

    expect(text).toContain('⚠️ Breaking changes, accepted by the minor changeset this PR adds');
    expect(text).toContain('<details open><summary>Breaking (1)</summary>\n\n```diff\n- demo.getThing res.name?: string\n```');
    expect(text).toContain('<details><summary>Additive (1)</summary>\n\n```diff\n+ demo.getThing res.tags?[]: string\n```');
  });

  it('names the bump a rejected breaking change needs', () => {
    expect(report(result({ breaking: removed }, { ok: false }), { against })).toContain(
      '❌ Breaking changes need a changeset for `@acme/server` with a minor or major bump (version 0.1.0); this PR adds none',
    );
  });

  it('cuts additive lines before breaking ones to stay under the limit, and links to the full list', () => {
    const additive = Array.from({ length: 500 }, (_, i) => `demo.getThing res.field${i}?: string`);
    const text = report(result({ breaking: removed, additive, added: false }, { bump: 'minor' }), { against, limit: 4000, fullUrl: 'https://example.test/run' });

    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).toContain('- demo.getThing res.name?: string');
    expect(text).toMatch(/… \d+ more; \[full list\]\(https:\/\/example\.test\/run\)/);
  });
});

describe('annotations', () => {
  it('warns when a changeset accepts breaking changes', () => {
    expect(annotations(result({ breaking: removed }, { bump: 'minor', ok: true }))).toEqual([
      '::warning title=API surface::1 breaking change in demo-api, accepted by the minor changeset this PR adds',
    ]);
  });

  it('errors when breaking changes have no big enough changeset', () => {
    expect(annotations(result({ breaking: removed }, { ok: false }))).toEqual([
      '::error title=API surface::1 breaking change in demo-api; breaking changes need a changeset for @acme/server with a minor or major bump (version 0.1.0); this PR adds none',
    ]);
  });

  it('stays quiet without breaking changes', () => {
    expect(annotations(result({ additive: ['demo.getThing res.tags?[]: string'] }))).toEqual([]);
  });
});
