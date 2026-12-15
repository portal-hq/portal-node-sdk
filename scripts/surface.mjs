// Public-surface snapshot of one API's generated client. Every method and every request/response field becomes one
// line, resolved through the type checker (scripts/surface-walk.mjs), so operationIds don't appear and can change
// freely. Union members are labelled by their schema name, which is an exported type anyway.
//   node scripts/surface.mjs custodian-api           compare with api-surface/custodian-api.txt; exit 1 on a breaking change
//   node scripts/surface.mjs custodian-api --update  write the snapshot
import fs from 'node:fs';
import path from 'node:path';
import { compareSurface } from './surface-compare.mjs';
import { surfaceLines } from './surface-walk.mjs';

const api = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!api) {
  console.error('usage: node scripts/surface.mjs <api> [--update]   (for example custodian-api)');
  process.exit(2);
}
const update = process.argv.includes('--update');
const root = path.resolve(import.meta.dirname, '..');
const entry = path.join(root, 'src', api, 'generated', `${api}.ts`);
const snapshotPath = path.join(root, 'api-surface', `${api}.txt`);
const prefix = api.replace(/-api$/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

// The hand-written exports of the root entry point and this API's, labelled like their import paths minus the scope.
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name.replace(/^@[^/]+\//, '');
const entryPoints = { [pkg]: path.join(root, 'src', 'index.ts'), [`${pkg}/${api}`]: path.join(root, 'src', api, 'index.ts') };
const current = surfaceLines(entry, prefix, entryPoints);

if (update || !fs.existsSync(snapshotPath)) {
  fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
  fs.writeFileSync(snapshotPath, current.join('\n') + '\n');
  console.log(`surface: wrote ${current.length} lines to ${path.relative(process.cwd(), snapshotPath)}`);
  process.exit(0);
}

const previous = fs.readFileSync(snapshotPath, 'utf8').trim().split('\n');
const { breaking, additive } = compareSurface(previous, current);
if (additive.length) console.log(`surface: ${additive.length} additive change(s)\n${additive.slice(0, 20).map((l) => `  + ${l}`).join('\n')}`);
if (breaking.length) {
  console.error(`surface: ${breaking.length} breaking change(s); review, then release them as a breaking version and run with --update\n${breaking.slice(0, 40).map((l) => `  ${l}`).join('\n')}`);
  process.exit(1);
}
console.log(`surface: no breaking changes (${current.length} lines)`);
