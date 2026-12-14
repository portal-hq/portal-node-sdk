// Compares two surface snapshots (see surface.mjs). Removing or changing anything breaks someone. Adding is fine,
// except a required request field in an object callers already send.

/**
 * @param {string[]} previous lines of the committed snapshot
 * @param {string[]} current lines of the snapshot generated now
 * @returns {{ breaking: string[], additive: string[] }} breaking changes prefixed `- ` (removed) or `+ ` (added)
 */
export function compareSurface(previous, current) {
  const prevSet = new Set(previous);
  const curSet = new Set(current);
  const removed = previous.filter((l) => !curSet.has(l));
  const added = current.filter((l) => !prevSet.has(l));

  // `custodian.getClient req.meta?.tags?[]: string` -> method, side, path tokens (`.meta?`, `.tags?`, `[]`) and type.
  // A field is required when its last named property has no `?`; its parent is the object that holds that property.
  function parseField(line) {
    const m = line.match(/^(\S+) (req|res)(\S*): (.*)$/);
    if (!m) return undefined;
    const [, method, side, path, type] = m;
    const tokens = path.split(/(?=[.[<])/).filter(Boolean);
    const last = tokens.findLastIndex((t) => t.startsWith('.'));
    const at = (k) => `${method} ${side}${tokens.slice(0, k).join('')}`;
    return {
      side,
      type,
      required: last >= 0 && !tokens[last].endsWith('?'),
      parent: at(Math.max(last, 0)),
      key: `${method} ${side}${tokens.map((t, i) => (i === last ? t.replace(/\?$/, '') : t)).join('')}`,
      prefixes: tokens.map((_, k) => at(k)),
    };
  }
  const requestArg = (line) => line.match(/^(\S+)\(req(\??)\)$/);

  const existingObjects = new Set();
  for (const line of previous) {
    const arg = requestArg(line);
    if (arg) existingObjects.add(`${arg[1]} req`);
    parseField(line)?.prefixes.forEach((p) => existingObjects.add(p));
  }
  const addedFields = added.map(parseField).filter(Boolean);

  // A request field that became optional, or a response field that became required, breaks nobody.
  function relaxed(line) {
    const arg = requestArg(line);
    if (arg) return arg[2] === '' && curSet.has(`${arg[1]}(req?)`);
    const before = parseField(line);
    const after = before && addedFields.find((f) => f.key === before.key && f.type === before.type);
    if (!after) return false;
    return before.side === 'req' ? before.required && !after.required : !before.required && after.required;
  }
  const changedKeys = new Set(removed.map(parseField).filter(Boolean).map((f) => f.key));
  const newRequired = added.filter((line) => {
    const f = parseField(line);
    return f?.side === 'req' && f.required && existingObjects.has(f.parent) && !changedKeys.has(f.key);
  });

  const breaking = [...removed.filter((l) => !relaxed(l)).map((l) => `- ${l}`), ...newRequired.map((l) => `+ ${l}  (new required request field)`)];
  const additive = added.filter((l) => !newRequired.includes(l));
  return { breaking, additive };
}
