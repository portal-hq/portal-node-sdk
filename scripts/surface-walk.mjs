// Walks an API client class through the type checker into the surface lines scripts/surface.mjs snapshots.
import ts from 'typescript';

/**
 * @param {string} entry path of the generated client module
 * @param {string} prefix line prefix for the API's methods, e.g. `custodian`
 * @returns {string[]} sorted, unique surface lines
 */
export function surfaceLines(entry, prefix) {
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
  // branch per member, `<Name>` or `<field,names>`.
  // A union member declared as a named schema (`components['schemas']['Evm']`) or a non-generic alias is labelled by that
  // name, so members with the same fields stay apart; any other member by its field names.
  function nameOf(t) {
    if (t.aliasSymbol && !t.aliasTypeArguments?.length) return t.aliasSymbol.name;
    const decl = t.symbol?.declarations?.[0];
    const parent = decl?.parent;
    if (decl && ts.isTypeLiteralNode(decl) && parent && ts.isPropertySignature(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    return undefined;
  }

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
      const branches = objects
      .map((o) => [nameOf(o) ?? checker.getPropertiesOfType(o).map((p) => p.name).sort().join(','), o])
      .sort(([a], [b]) => a.localeCompare(b));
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
  return [...new Set(lines)].sort();
}
