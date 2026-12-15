// Breaking-change check: compares every API's public surface (each method, request/response field and exported type,
// resolved through the type checker by scripts/surface-walk.mjs) at the merge-base with a base ref against the working
// tree. Exits 1 on a breaking change unless the working tree adds a changeset for the package with a minor or major
// bump before 1.0, or a major bump from 1.0. In GitHub Actions it also writes the job summary, annotations and a
// `changed` step output.
//   node scripts/surface.mjs                              against origin/main
//   node scripts/surface.mjs --base <ref>                 against another branch or commit
//   node scripts/surface.mjs --comment <file>             also write the PR comment body to <file>
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { checkSurface } from './surface-check.mjs';
import { annotations, report, verdict } from './surface-report.mjs';

let options;
try {
  ({ values: options } = parseArgs({ options: { base: { type: 'string', default: 'origin/main' }, comment: { type: 'string' } } }));
} catch {
  console.error('usage: node scripts/surface.mjs [--base <ref>] [--comment <file>]   (base defaults to origin/main)');
  process.exit(2);
}

const result = checkSurface({ root: path.resolve(import.meta.dirname, '..'), base: options.base });
const against = `${options.base} (${result.base.slice(0, 7)})`;

const list = (lines, max, mark = '') => [...lines.slice(0, max).map((l) => `  ${mark}${l}`), ...(lines.length > max ? [`  … ${lines.length - max} more`] : [])];
for (const { api, breaking, additive, added } of result.apis) {
  console.log(`surface ${api}: ${breaking.length} breaking, ${additive.length} additive against ${against}${added ? '; new in this PR' : ''}`);
  const lines = [...list(breaking, 40), ...list(additive, 20, '+ ')];
  if (lines.length) console.log(lines.join('\n'));
}
(result.ok ? console.log : console.error)(`surface: ${verdict(result)}`);

const env = process.env;
if (env.GITHUB_ACTIONS) for (const line of annotations(result)) console.log(line);
if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, report(result, { against }));
if (env.GITHUB_OUTPUT) {
  const changed = result.apis.some((a) => a.breaking.length || a.additive.length);
  fs.appendFileSync(env.GITHUB_OUTPUT, `changed=${changed}\n`);
}
if (options.comment) {
  // GitHub refuses comments over 65,536 characters; the job summary keeps the full list.
  const run = env.GITHUB_RUN_ID && `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  fs.writeFileSync(options.comment, report(result, { against, limit: 60_000, fullUrl: run }));
}
process.exit(result.ok ? 0 : 1);
