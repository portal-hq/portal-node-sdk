// Formats a checkSurface result (scripts/surface-check.mjs) for people: the verdict, the markdown that goes to the job
// summary and the PR comment, and the annotations on the run.

export const MARKER = '<!-- api-surface -->';

const hasBreaking = (r) => r.apis.some((a) => a.breaking.length > 0);
const acceptedBy = (r) => `accepted by the ${r.bump} changeset this PR adds`;
const needs = (r, pkg = r.package) =>
  `breaking changes need a changeset for ${pkg} with a ${r.accepted.join(' or ')} bump (version ${r.version})` +
  (r.bump ? `; this PR's changesets bump ${r.bump}` : '; this PR adds none');

/** One sentence on the result, for the console and the report. */
export function verdict(r, pkg = r.package) {
  if (!hasBreaking(r)) return r.apis.some((a) => a.additive.length > 0) ? 'No breaking changes' : 'No API changes';
  if (r.ok) return `Breaking changes, ${acceptedBy(r)}`;
  const text = needs(r, pkg);
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * Markdown for the job summary and the PR comment, starting with MARKER. Over `limit` characters, additive lines are cut
 * before breaking ones, and each cut list ends with a count and a link to `fullUrl`.
 * @param {ReturnType<typeof import('./surface-check.mjs').checkSurface>} r
 * @param {{ against: string, limit?: number, fullUrl?: string }} options
 */
export function report(r, { against, limit = Infinity, fullUrl } = {}) {
  const icon = !hasBreaking(r) ? '✅' : r.ok ? '⚠️' : '❌';
  const lists = r.apis.map((a) => ({ breaking: a.breaking, additive: a.additive.map((l) => `+ ${l}`) }));
  const shown = lists.map((l) => ({ breaking: l.breaking.length, additive: l.additive.length }));
  // Cutting order: additive lists (last API first), then breaking ones.
  const last = [...lists.keys()].reverse();
  const order = [...last.map((i) => [i, 'additive']), ...last.map((i) => [i, 'breaking'])];

  const block = (title, lines, count, open) => {
    if (!lines.length) return '';
    const more = lines.length - count;
    const cut = more ? `\n… ${more} more${fullUrl ? `; [full list](${fullUrl})` : ''}\n` : '';
    const body = count ? `\`\`\`diff\n${lines.slice(0, count).join('\n')}\n\`\`\`\n` : '';
    return `<details${open ? ' open' : ''}><summary>${title} (${lines.length})</summary>\n\n${body}${cut}\n</details>\n`;
  };
  const render = () =>
    [
      `${MARKER}\n## API surface against \`${against}\`\n`,
      `${icon} ${verdict(r, `\`${r.package}\``)}\n`,
      ...r.apis.map(
        (a, i) =>
          `### \`${a.api}\`${a.added ? ' (new in this PR)' : ''}\n\n` +
          (a.breaking.length || a.additive.length ? '' : 'No changes.\n') +
          block('Breaking', lists[i].breaking, shown[i].breaking, true) +
          block('Additive', lists[i].additive, shown[i].additive, false),
      ),
    ].join('\n');

  let text = render();
  // Room for the "… N more" lines, so cutting lines doesn't push the text back over.
  const reserve = 100 * order.length + (fullUrl?.length ?? 0) * order.length;
  for (const [i, side] of order) {
    if (text.length <= limit) break;
    let excess = text.length - limit + reserve;
    while (excess > 0 && shown[i][side] > 0) excess -= lists[i][side][--shown[i][side]].length + 1;
    text = render();
  }
  return text;
}

// Workflow command data can't hold `%`, CR or LF.
const escape = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** GitHub Actions annotations: a warning when a changeset accepts breaking changes, an error when none does. */
export function annotations(r) {
  const apis = r.apis.filter((a) => a.breaking.length > 0);
  if (!apis.length) return [];
  const n = apis.reduce((sum, a) => sum + a.breaking.length, 0);
  const what = `${n} breaking change${n === 1 ? '' : 's'} in ${apis.map((a) => a.api).join(', ')}`;
  return [r.ok ? `::warning title=API surface::${escape(`${what}, ${acceptedBy(r)}`)}` : `::error title=API surface::${escape(`${what}; ${needs(r)}`)}`];
}
