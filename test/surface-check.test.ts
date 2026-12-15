import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSurface } from '../scripts/surface-check.mjs';

// A throwaway git repo shaped like this package: one API (`demo-api`) whose generated client has one method.
const repos: string[] = [];
afterEach(() => repos.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-check-'));
  repos.push(dir);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const pkg = (version: string) => write('package.json', JSON.stringify({ name: '@acme/server', version }));
  const client = (response: string) => {
    write('sdk-names/demo-api.yaml', '{}\n');
    write('src/index.ts', "export const version = '0.0.0';\n");
    write('src/demo-api/index.ts', "export { DemoApi } from './generated/demo-api.js';\n");
    write('src/demo-api/generated/demo-api.ts', `export class DemoApi {\n  getThing(req: { id: string }): Promise<${response}> {\n    return Promise.resolve(undefined as never);\n  }\n}\n`);
  };
  const changeset = (file: string, bump: string) => write(`.changeset/${file}.md`, `---\n'@acme/server': ${bump}\n---\n\nA change.\n`);
  const commitBase = () => {
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'pr');
  };
  return { dir, write, pkg, client, changeset, commitBase, check: () => checkSurface({ root: dir, base: 'main' }) };
}

// The base has `getThing` returning `{ id, name? }`; the working tree is the PR head.
function onBase(version = '0.1.0') {
  const r = repo();
  r.pkg(version);
  r.client('{ id: string; name?: string }');
  r.commitBase();
  return r;
}

// Each check builds git repos and runs the TypeScript compiler twice; with coverage on CI that takes seconds.
describe('checkSurface', { timeout: 30_000 }, () => {
  it('breaks on a response field the head removed, and fails without a changeset', () => {
    const r = onBase();
    r.client('{ id: string }');

    const result = r.check();

    expect(result.apis).toEqual([{ api: 'demo-api', breaking: ['- demo.getThing res.name?: string'], additive: [], added: false }]);
    expect(result.ok).toBe(false);
    expect(result.accepted).toEqual(['minor', 'major']);
  });

  it('passes an added optional field as additive, with no changeset', () => {
    const r = onBase();
    r.client('{ id: string; name?: string; tags?: string[] }');

    const result = r.check();

    expect(result.apis[0]).toMatchObject({ breaking: [], additive: ['demo.getThing res.tags?[]: string'] });
    expect(result.ok).toBe(true);
  });

  it('accepts a breaking change before 1.0 when the PR adds a minor changeset', () => {
    const r = onBase('0.1.0');
    r.client('{ id: string }');
    r.changeset('drop-name', 'minor');

    expect(r.check()).toMatchObject({ bump: 'minor', ok: true });
  });

  it('rejects a patch changeset for a breaking change', () => {
    const r = onBase('0.1.0');
    r.client('{ id: string }');
    r.changeset('drop-name', 'patch');

    expect(r.check()).toMatchObject({ bump: 'patch', ok: false });
  });

  it('rejects a minor changeset for a breaking change from 1.0', () => {
    const r = onBase('1.2.0');
    r.client('{ id: string }');
    r.changeset('drop-name', 'minor');

    expect(r.check()).toMatchObject({ accepted: ['major'], bump: 'minor', ok: false });
  });

  it('accepts a major changeset for a breaking change from 1.0', () => {
    const r = onBase('1.2.0');
    r.client('{ id: string }');
    r.changeset('drop-name', 'major');

    expect(r.check()).toMatchObject({ bump: 'major', ok: true });
  });

  it("doesn't count a changeset already on the base", () => {
    const r = repo();
    r.pkg('0.1.0');
    r.client('{ id: string; name?: string }');
    r.changeset('earlier', 'minor');
    r.commitBase();
    r.client('{ id: string }');

    expect(r.check()).toMatchObject({ bump: undefined, ok: false });
  });

  it('treats the whole surface as additive when the base has no generated code', () => {
    const r = repo();
    r.write('README.md', '# Demo\n');
    r.commitBase();
    r.pkg('0.0.0');
    r.client('{ id: string }');

    const result = r.check();

    expect(result.apis).toEqual([
      {
        api: 'demo-api',
        breaking: [],
        additive: ['demo.getThing req.id: string', 'demo.getThing res.id: string', 'demo.getThing(req)', 'server:version res: string'],
        added: true,
      },
    ]);
    expect(result.ok).toBe(true);
  });
});
