// Compares each API's public surface at a base commit with the working tree (scripts/surface.mjs is the command).
// Both sides are walked with this checkout's walker and rules, so a change to either never reads as an API change.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareSurface } from './surface-compare.mjs';
import { surfaceLines } from './surface-walk.mjs';

const BUMPS = ['patch', 'minor', 'major'];
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const apisIn = (root) => {
  const dir = path.join(root, 'sdk-names');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -'.yaml'.length)) : [];
};

// An API's surface lines in a source tree, or undefined when the tree has no generated client for it.
function apiSurface(root, api) {
  const entry = path.join(root, 'src', api, 'generated', `${api}.ts`);
  if (!fs.existsSync(entry)) return undefined;
  const prefix = api.replace(/-api$/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  // The hand-written exports of the root entry point and this API's, labelled like their import paths minus the scope.
  const pkg = readJson(path.join(root, 'package.json')).name.replace(/^@[^/]+\//, '');
  return surfaceLines(entry, prefix, { [pkg]: path.join(root, 'src', 'index.ts'), [`${pkg}/${api}`]: path.join(root, 'src', api, 'index.ts') });
}

// Changeset file name -> its bump for `pkg` (undefined when it doesn't bump the package).
function changesets(root, pkg) {
  const dir = path.join(root, '.changeset');
  if (!fs.existsSync(dir)) return new Map();
  return new Map(
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md') && f !== 'README.md')
      .map((f) => {
        const front = fs.readFileSync(path.join(dir, f), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
        const bump = front
          .split(/\r?\n/)
          .map((l) => l.match(/^\s*(['"]?)(.+?)\1\s*:\s*(\w+)\s*$/))
          .find((m) => m?.[2] === pkg)?.[3];
        return [f, bump];
      }),
  );
}

/**
 * @param {{ root: string, base: string }} options `root`: the checkout to check; its working tree is the head.
 *   `base`: a git ref; the base is its merge-base with HEAD.
 */
export function checkSurface({ root, base }) {
  const git = (args, opts = {}) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30, ...opts });
  const baseSha = git(['merge-base', base, 'HEAD'], { encoding: 'utf8' }).trim();
  const baseRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'surface-base-'));
  try {
    execFileSync('tar', ['-x', '-C', baseRoot], { input: git(['archive', baseSha]) });
    const { name, version } = readJson(path.join(root, 'package.json'));

    const apis = [...new Set([...apisIn(baseRoot), ...apisIn(root)])].sort().map((api) => {
      const before = apiSurface(baseRoot, api);
      const after = apiSurface(root, api) ?? [];
      // An API the base doesn't have yet is all additive.
      if (!before) return { api, breaking: [], additive: after, added: true };
      return { api, ...compareSurface(before, after), added: false };
    });

    // Only changesets this PR adds count; one already on the base belongs to an earlier PR.
    const onBase = changesets(baseRoot, name);
    const bump = [...changesets(root, name)]
      .filter(([file, b]) => b && !onBase.has(file))
      .map(([, b]) => b)
      .sort((a, b) => BUMPS.indexOf(b) - BUMPS.indexOf(a))[0];
    // Before 1.0 a breaking change is a minor bump; from 1.0 it's a major one.
    const accepted = Number(version.split('.')[0]) >= 1 ? ['major'] : ['minor', 'major'];
    const breaking = apis.some((a) => a.breaking.length > 0);
    return { base: baseSha, package: name, version, apis, bump, accepted, ok: !breaking || accepted.includes(bump) };
  } finally {
    fs.rmSync(baseRoot, { recursive: true, force: true });
  }
}
