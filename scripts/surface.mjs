// Public-surface snapshot of one API's generated client. Every method and every request/response field becomes one
// line, resolved through the type checker, so internal names (operationIds, schema aliases) don't appear and can
// change freely.
//   node scripts/surface.mjs custodian-api           compare with api-surface/custodian-api.txt; exit 1 on a breaking change
//   node scripts/surface.mjs custodian-api --update  write the snapshot
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { compareSurface } from './surface-compare.mjs';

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

const program = ts.createProgram([entry], { strict: true, target: ts.ScriptTarget.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [], noEmit: true, allowImportingTsExtensions: true });
const checker = program.getTypeChecker();
const file = program.getSourceFile(entry);
const moduleSymbol = checker.getSymbolAtLocation(file);
const exportsOf = checker.getExportsOfModule(moduleSymbol);
const apiClass = exportsOf.find((s) => s.flags & ts.SymbolFlags.Class);
const lines = [];

const PRIMITIVE = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.BigIntLike;
const leaf = (t) => checker.typeToString(t, undefined, ts.TypeFormatFlags.NoTruncation);
const propType = (p) => checker.getTypeOfSymbolAtLocation(p, file);
// `string & {}` (a string that keeps literal autocomplete) is a string, not an object with String's methods.
const isPrimitive = (t) => t.flags & PRIMITIVE || (t.isIntersection() && t.types.some((m) => m.flags & PRIMITIVE));
const isObject = (t) => !isPrimitive(t) && checker.getPropertiesOfType(t).length > 0;

// One line per field: `<prefix>.<field>?: <type>`; objects recurse, arrays add `[]`, records `[string]`, object unions get a
// branch per member.
function walk(t, prefix, stack) {
  if (stack.includes(t) || stack.length > 10) return lines.push(`${prefix}: (recursive)`);
  if (checker.isArrayType(t)) return walk(checker.getTypeArguments(t)[0], `${prefix}[]`, [...stack, t]);
  if (t.isUnion()) {
    // `?` already says a field may be missing, so `undefined` is left out of the type.
    const members = t.types.filter((m) => !(m.flags & ts.TypeFlags.Undefined));
    if (members.length === 1) return walk(members[0], prefix, stack);
    const objects = members.filter(isObject);
    const rest = members.filter((m) => !isObject(m));
    if (!objects.length) return lines.push(`${prefix}: ${rest.map(leaf).sort().join(' | ')}`);
    if (rest.length) lines.push(`${prefix}: ${rest.map(leaf).sort().join(' | ')} | object`);
    const branches = objects.map((o) => [checker.getPropertiesOfType(o).map((p) => p.name).sort().join(','), o]).sort(([a], [b]) => a.localeCompare(b));
    return branches.forEach(([keys, o]) => walk(o, `${prefix}<${keys}>`, [...stack, t]));
  }
  // A record (`{ [key: string]: T }`) walks T under `[string]`, so its fields compare one by one.
  const indexes = t.flags & ts.TypeFlags.Object ? checker.getIndexInfosOfType(t) : [];
  if (!isObject(t) && !indexes.length) return lines.push(`${prefix}: ${leaf(t)}`);
  for (const p of [...checker.getPropertiesOfType(t)].sort((a, b) => a.name.localeCompare(b.name))) {
    const optional = p.flags & ts.SymbolFlags.Optional ? '?' : '';
    walk(propType(p), `${prefix}.${p.name}${optional}`, [...stack, t]);
  }
  for (const info of indexes) walk(info.type, `${prefix}[${leaf(info.keyType)}]`, [...stack, t]);
}

function walkApi(t, name) {
  for (const p of [...checker.getPropertiesOfType(t)].sort((a, b) => a.name.localeCompare(b.name))) {
    if (p.name.startsWith('#') || p.name.startsWith('__')) continue;
    const pt = propType(p);
    const sig = checker.getSignaturesOfType(pt, ts.SignatureKind.Call)[0];
    const full = `${name}.${p.name}`;
    if (!sig) { walkApi(pt, full); continue; }
    const [req] = sig.getParameters();
    const reqOptional = req.valueDeclaration && (req.valueDeclaration.initializer || req.valueDeclaration.questionToken) ? '?' : '';
    lines.push(`${full}(req${reqOptional})`);
    walk(propType(req), `${full} req`, []);
    walk(checker.getAwaitedType(sig.getReturnType()), `${full} res`, []);
  }
}

walkApi(checker.getDeclaredTypeOfSymbol(apiClass), prefix);
for (const s of exportsOf) if (s !== apiClass) lines.push(`export type ${s.name}`);
const current = [...new Set(lines)].sort();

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
