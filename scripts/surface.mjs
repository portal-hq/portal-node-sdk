// Breaking-change check: compares every API's public surface (each method, request/response field and exported type,
// resolved through the type checker by scripts/surface-walk.mjs) at the merge-base with a base ref against the working
// tree. Exits 1 on a breaking change unless the working tree adds a changeset for the package with a minor or major
// bump before 1.0, or a major bump from 1.0. In GitHub Actions the diff also goes to the job summary.
//   node scripts/surface.mjs                 against origin/main
//   node scripts/surface.mjs --base <ref>    against another branch or commit
import fs from 'node:fs';
import path from 'node:path';
import { checkSurface } from './surface-check.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--base');
const base = at >= 0 ? args[at + 1] : 'origin/main';
if (!base || args.length !== (at >= 0 ? 2 : 0)) {
  console.error('usage: node scripts/surface.mjs [--base <ref>]   (default origin/main)');
  process.exit(2);
}

const result = checkSurface({ root: path.resolve(import.meta.dirname, '..'), base });
const against = `${base} (${result.base.slice(0, 7)})`;
const breaking = result.apis.some((a) => a.breaking.length > 0);
const verdict = !breaking
  ? 'no breaking changes'
  : result.ok
    ? `breaking changes, accepted by the ${result.bump} changeset this PR adds`
    : `breaking changes need a changeset for ${result.package} with a ${result.accepted.join(' or ')} bump (version ${result.version})` +
      (result.bump ? `; this PR's changesets bump ${result.bump}` : '; this PR adds none');

const list = (lines, max, mark = '') => [...lines.slice(0, max).map((l) => `  ${mark}${l}`), ...(lines.length > max ? [`  … ${lines.length - max} more`] : [])];
for (const { api, breaking: b, additive, added } of result.apis) {
  console.log(`surface ${api}: ${b.length} breaking, ${additive.length} additive against ${against}${added ? '; new in this PR' : ''}`);
  const lines = [...list(b, 40), ...list(additive, 20, '+ ')];
  if (lines.length) console.log(lines.join('\n'));
}
(result.ok ? console.log : console.error)(`surface: ${verdict}`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const block = (title, lines, open) =>
    lines.length ? `<details${open ? ' open' : ''}><summary>${title} (${lines.length})</summary>\n\n\`\`\`diff\n${lines.join('\n')}\n\`\`\`\n\n</details>\n` : '';
  const summary = [
    `## API surface against \`${against}\`\n`,
    `${result.ok ? '✅' : '❌'} ${verdict.replace(result.package, `\`${result.package}\``)}\n`,
    ...result.apis.map(
      (a) =>
        `### \`${a.api}\`${a.added ? ' (new in this PR)' : ''}\n\n` +
        (a.breaking.length || a.additive.length ? '' : 'No changes.\n') +
        block('Breaking', a.breaking, true) +
        block('Additive', a.additive.map((l) => `+ ${l}`), false),
    ),
  ];
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n'));
}
process.exit(result.ok ? 0 : 1);
