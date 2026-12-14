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
  // `key` and `parent` drop every `?`, so a field keeps its identity when it or an object above it changes optionality;
  // `optional` records each named property's `?` to judge that change.
  function parseField(line) {
    const m = line.match(/^(\S+) (req|res)(\S*): (.*)$/);
    if (!m) return undefined;
    const [, method, side, path, type] = m;
    const tokens = path.split(/(?=[.[<])/).filter(Boolean);
    const plain = tokens.map((t) => (t.startsWith('.') ? t.replace(/\?$/, '') : t));
    const last = tokens.findLastIndex((t) => t.startsWith('.'));
    const at = (k) => `${method} ${side}${plain.slice(0, k).join('')}`;
    return {
      side,
      type,
      required: last >= 0 && !tokens[last].endsWith('?'),
      optional: tokens.filter((t) => t.startsWith('.')).map((t) => t.endsWith('?')),
      parent: at(Math.max(last, 0)),
      key: at(tokens.length),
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

  // Making a request field or an object above it optional breaks nobody, nor does making a response one required.
  // Types follow the same rule: a request type may widen and a response type may narrow.
  function relaxed(line) {
    const arg = requestArg(line);
    if (arg) return arg[2] === '' && curSet.has(`${arg[1]}(req?)`);
    const before = parseField(line);
    const after = before && addedFields.find((f) => f.key === before.key);
    if (!after) return false;
    const isReq = before.side === 'req';
    const loosened = isReq ? [false, true] : [true, false];
    const optionality = before.optional.every((was, i) => was === after.optional[i] || (was === loosened[0] && after.optional[i] === loosened[1]));
    return optionality && (isReq ? accepts(after.type, before.type) : accepts(before.type, after.type));
  }

  // Whether every value of type `narrow` is also a value of `wide`. Only plain unions of literals and primitives are
  // compared member by member; any other type must match exactly. `string & {}` is a string.
  function accepts(wide, narrow) {
    if (wide === narrow) return true;
    const members = (t) => (/[{}()<>[\]]/.test(t.replace(/string & \{\}/g, '')) ? undefined : t.split(' | ').map((m) => (m === 'string & {}' ? 'string' : m)));
    const w = members(wide);
    const n = members(narrow);
    if (!w || !n) return false;
    return n.every((m) => w.includes(m) || (w.includes('string') && /^"/.test(m)));
  }

  // A request object that became a union still takes every old call if one member has exactly the old fields: each
  // old line reappears under `<keys>`, where keys are the old object's field names, with a type at least as wide.
  function keysAt(prefix) {
    const keys = new Set();
    for (const l of previous) if (l.startsWith(`${prefix}.`)) keys.add(l.slice(prefix.length + 1).match(/^[^.?[<:]+/)[0]);
    return [...keys].sort().join(',');
  }
  function widenedToUnion(line) {
    const m = line.match(/^(\S+ req)(\S*): (.*)$/);
    if (!m) return false;
    const [, head, path, type] = m;
    const tokens = path.split(/(?=[.[<])/).filter(Boolean);
    return tokens.some((t, i) => {
      if (!t.startsWith('.')) return false;
      const prefix = head + tokens.slice(0, i).join('');
      const widened = `${prefix}<${keysAt(prefix)}>${tokens.slice(i).join('')}: `;
      return current.some((l) => l.startsWith(widened) && accepts(l.slice(widened.length), type));
    });
  }
  const changedKeys = new Set(removed.map(parseField).filter(Boolean).map((f) => f.key));
  const newRequired = added.filter((line) => {
    const f = parseField(line);
    return f?.side === 'req' && f.required && existingObjects.has(f.parent) && !changedKeys.has(f.key);
  });

  const breaking = [...removed.filter((l) => !relaxed(l) && !widenedToUnion(l)).map((l) => `- ${l}`), ...newRequired.map((l) => `+ ${l}  (new required request field)`)];
  const additive = added.filter((l) => !newRequired.includes(l));
  return { breaking, additive };
}
