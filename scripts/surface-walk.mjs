// Walks an API client through the type checker into the surface lines scripts/surface-check.mjs compares.
import path from 'node:path';
import ts from 'typescript';

const OPTIONS = { strict: true, target: ts.ScriptTarget.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [], noEmit: true, allowImportingTsExtensions: true };
const resolved = (checker, s) => (s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
const callOf = (checker, t) => checker.getSignaturesOfType(t, ts.SignatureKind.Call)[0];
const literalsOf = (t) => (t?.isUnion() ? t.types : t ? [t] : []).filter((m) => m.isStringLiteral() || m.isNumberLiteral()).map((m) => JSON.stringify(m.value)).sort();

// Every method of a client type, nested namespaces included, with its property path.
function eachMethod(checker, t, at, visit) {
  for (const p of checker.getPropertiesOfType(t)) {
    if (p.name.startsWith('#') || p.name.startsWith('__') || at.length > 4) continue;
    const pt = checker.getTypeOfSymbol(p);
    const sig = callOf(checker, pt);
    if (sig) visit([...at, p.name], sig);
    else eachMethod(checker, pt, [...at, p.name], visit);
  }
}
const isClient = (checker, t) => checker.getPropertiesOfType(t).some((p) => callOf(checker, checker.getTypeOfSymbol(p)));

// The public type checker API can't instantiate a generic, so a generated module does it: `Parameters` and `ReturnType`
// put a factory's generic method at its type parameter's constraint, and `Alias<"x">` resolves a generic alias for each
// literal its parameter allows. Returns the module text and the export name for each key, or undefined when there's none.
function shimFor(program, entryPoints) {
  const checker = program.getTypeChecker();
  const text = [];
  const names = new Map();
  const add = (key, type) => {
    names.set(key, `T${names.size}`);
    text.push(`export type ${names.get(key)} = ${type};`);
  };
  Object.entries(entryPoints).forEach(([label, file], i) => {
    text.push(`import type * as E${i} from ${JSON.stringify(path.resolve(file))};`);
    for (const exported of checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)))) {
      const s = resolved(checker, exported);
      if (s.flags & ts.SymbolFlags.Function) {
        const client = callOf(checker, checker.getTypeOfSymbol(s)).getReturnType();
        if (!isClient(checker, client)) continue;
        eachMethod(checker, client, [], (at, sig) => {
          if (!sig.typeParameters?.length) return;
          const method = `ReturnType<typeof E${i}.${exported.name}>${at.map((k) => `[${JSON.stringify(k)}]`).join('')}`;
          add(`${label}:${exported.name}.${at.join('.')} req`, `Parameters<${method}>[0]`);
          add(`${label}:${exported.name}.${at.join('.')} res`, `Awaited<ReturnType<${method}>>`);
        });
      } else if (s.flags & ts.SymbolFlags.TypeAlias) {
        const params = s.declarations?.[0]?.typeParameters;
        if (params?.length !== 1) continue;
        for (const literal of literalsOf(checker.getBaseConstraintOfType(checker.getTypeAtLocation(params[0])))) {
          add(`${label}:${exported.name}<${literal}>`, `E${i}.${exported.name}<${literal}>`);
        }
      }
    }
  });
  return names.size ? { text: text.join('\n'), names } : undefined;
}

/**
 * @param {string} entry path of the generated client module
 * @param {string} prefix line prefix for the API's methods, e.g. `custodian`
 * @param {Record<string, string>} [entryPoints] package entry points by label (e.g. `server/custodian-api`), for their
 *   hand-written exports
 * @returns {string[]} sorted, unique surface lines
 */
export function surfaceLines(entry, prefix, entryPoints = {}) {
  const roots = [entry, ...Object.values(entryPoints)];
  const first = ts.createProgram(roots, OPTIONS);
  const shim = shimFor(first, entryPoints);
  const shimFile = path.join(path.dirname(path.resolve(entry)), '__surface-shim.ts');
  let program = first;
  if (shim) {
    const host = ts.createCompilerHost(OPTIONS);
    const { getSourceFile, fileExists, readFile } = host;
    const isShim = (name) => path.resolve(name) === shimFile;
    host.getSourceFile = (name, ...rest) => (isShim(name) ? ts.createSourceFile(name, shim.text, ts.ScriptTarget.ES2022, true) : getSourceFile.call(host, name, ...rest));
    host.fileExists = (name) => isShim(name) || fileExists.call(host, name);
    host.readFile = (name) => (isShim(name) ? shim.text : readFile.call(host, name));
    program = ts.createProgram([...roots, shimFile], OPTIONS, host, first);
  }
  const checker = program.getTypeChecker();
  const shimTypes = new Map(
    shim ? checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(shimFile))).map((s) => [s.name, checker.getDeclaredTypeOfSymbol(s)]) : [],
  );
  const instantiated = (key) => shimTypes.get(shim?.names.get(key));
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

  // `required`: a field that is always present, so `undefined` in its type is part of the contract.
  function walk(t, prefix, stack, required = false) {
    if (stack.includes(t) || stack.length > 10) return lines.push(`${prefix}: (recursive)`);
    if (checker.isArrayType(t)) return walk(checker.getTypeArguments(t)[0], `${prefix}[]`, [...stack, t]);
    if (t.isUnion()) {
      // On an optional field `?` already says it may be missing, so `undefined` is left out of the type.
      const members = required ? t.types : t.types.filter((m) => !(m.flags & ts.TypeFlags.Undefined));
      if (members.length === 1) return walk(members[0], prefix, stack, required);
      const objects = members.filter(isObject);
      const rest = members.filter((m) => !isObject(m));
      if (!objects.length) return lines.push(`${prefix}: ${rest.map(leaf).sort().join(' | ')}`);
      if (rest.length) lines.push(`${prefix}: ${rest.map(leaf).sort().join(' | ')} | object`);
      const branches = objects
      .map((o) => [nameOf(o) ?? checker.getPropertiesOfType(o).map((p) => p.name).sort().join(','), o])
      .sort(([a], [b]) => a.localeCompare(b));
      return branches.forEach(([keys, o]) => walk(o, `${prefix}<${keys}>`, [...stack, t]));
    }
    // A platform type (`AbortSignal`, `Response`) is recorded by name: its members belong to the runtime, not the SDK.
    if (t.symbol?.declarations?.length && t.symbol.declarations.every((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()))) {
      return lines.push(`${prefix}: ${leaf(t)}`);
    }
    // A record (`{ [key: string]: T }`) walks T under `[string]`, so its fields compare one by one.
    const indexes = t.flags & ts.TypeFlags.Object ? checker.getIndexInfosOfType(t) : [];
    if (!isObject(t) && !indexes.length) return lines.push(`${prefix}: ${leaf(t)}`);
    for (const p of [...checker.getPropertiesOfType(t)].sort((a, b) => a.name.localeCompare(b.name))) {
      const optional = p.flags & ts.SymbolFlags.Optional ? '?' : '';
      walk(propType(p), `${prefix}.${p.name}${optional}`, [...stack, t], !optional);
    }
    for (const info of indexes) walk(info.type, `${prefix}[${leaf(info.keyType)}]`, [...stack, t]);
  }

  // `factory`: the `<label>:<name>` of the factory that returns `t`, to find its generic methods in the shim.
  function walkApi(t, name, factory, at = []) {
    for (const p of [...checker.getPropertiesOfType(t)].sort((a, b) => a.name.localeCompare(b.name))) {
      if (p.name.startsWith('#') || p.name.startsWith('__')) continue;
      const pt = propType(p);
      const sig = callOf(checker, pt);
      const full = `${name}.${p.name}`;
      if (!sig) { walkApi(pt, full, factory, [...at, p.name]); continue; }
      const [req] = sig.getParameters();
      const reqOptional = req.valueDeclaration && (req.valueDeclaration.initializer || req.valueDeclaration.questionToken) ? '?' : '';
      const key = `${factory}.${[...at, p.name].join('.')}`;
      const generic = factory && sig.typeParameters?.length;
      lines.push(`${full}(req${reqOptional})`);
      walk(generic ? instantiated(`${key} req`) : propType(req), `${full} req`, []);
      walk(generic ? instantiated(`${key} res`) : checker.getAwaitedType(sig.getReturnType()), `${full} res`, []);
      // Later parameters (`opts?: CallOptions`) by type: the options type's fields are walked at its entry point.
      for (const param of sig.getParameters().slice(1)) {
        const optional = param.valueDeclaration && (param.valueDeclaration.initializer || param.valueDeclaration.questionToken);
        const type = propType(param);
        lines.push(`${full} ${param.name}${optional ? '?' : ''}: ${leaf(optional ? checker.getNonNullableType(type) : type)}`);
      }
    }
  }

  // An entry point's hand-written exports, as `<label>:<export>` lines. Generated exports are left to the client walk.
  // Options and other plain object types are request fields; class fields and constants are response fields; anything
  // with methods or type parameters is recorded by name, and a generic alias also by what it resolves to for each
  // literal its parameter allows (`BuildTransactionResultFor<"solana"> res: SolanaTransactionResult`).
  const isFunction = (t) => checker.getSignaturesOfType(t, ts.SignatureKind.Call).length > 0;
  const generated = (s) => s.declarations?.some((d) => /[\\/]generated[\\/]/.test(d.getSourceFile().fileName));
  function walkEntryPoint(label, path) {
    const source = program.getSourceFile(path);
    for (const exported of checker.getExportsOfModule(checker.getSymbolAtLocation(source))) {
      const s = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      if (generated(s)) continue;
      const at = `${label}:${exported.name}`;
      if (s.flags & ts.SymbolFlags.Function) {
        const sig = checker.getSignaturesOfType(checker.getTypeOfSymbol(s), ts.SignatureKind.Call)[0];
        const [param] = sig.getParameters();
        const optional = param?.valueDeclaration && (param.valueDeclaration.initializer || param.valueDeclaration.questionToken) ? '?' : '';
        lines.push(`${at}(req${optional})`);
        if (param) walk(checker.getTypeOfSymbol(param), `${at} req`, []);
        lines.push(`${at} res: ${leaf(sig.getReturnType())}`);
      } else if (s.flags & ts.SymbolFlags.Class) {
        const instance = checker.getDeclaredTypeOfSymbol(s);
        for (const p of [...checker.getPropertiesOfType(instance)].sort((a, b) => a.name.localeCompare(b.name))) {
          const type = checker.getTypeOfSymbol(p);
          if (isFunction(type)) continue;
          const optional = p.flags & ts.SymbolFlags.Optional;
          walk(type, `${at} res.${p.name}${optional ? '?' : ''}`, [], !optional);
        }
      } else if (s.flags & ts.SymbolFlags.Variable) {
        // A constant's value (`version`) changes every release; its type is what callers rely on.
        walk(checker.getBaseTypeOfLiteralType(checker.getTypeOfSymbol(s)), `${at} res`, [], true);
      } else {
        const type = checker.getDeclaredTypeOfSymbol(s);
        const generic = s.declarations?.some((d) => d.typeParameters?.length);
        const plain = !generic && isObject(type) && checker.getPropertiesOfType(type).every((p) => !isFunction(checker.getTypeOfSymbol(p)));
        if (plain) walk(type, `${at} req`, []);
        else lines.push(`export type ${at}`);
        for (const [key, name] of shim?.names ?? []) {
          if (!key.startsWith(`${at}<`)) continue;
          const t = shimTypes.get(name);
          lines.push(`${key} res: ${nameOf(t) ?? leaf(t)}`);
        }
      }
    }
  }

  // The API is the client the entry points' factories return (it may leave out or narrow generated methods); without a
  // factory, the generated class.
  const factories = Object.entries(entryPoints).flatMap(([label, file]) =>
    checker
      .getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)))
      .map((exported) => [exported, resolved(checker, exported)])
      .filter(([, s]) => s.flags & ts.SymbolFlags.Function && !generated(s))
      .map(([exported, s]) => [`${label}:${exported.name}`, callOf(checker, checker.getTypeOfSymbol(s)).getReturnType()])
      .filter(([, t]) => isClient(checker, t)),
  );
  if (factories.length) for (const [factory, t] of factories) walkApi(t, prefix, factory);
  else walkApi(checker.getDeclaredTypeOfSymbol(apiClass), prefix);
  for (const s of exportsOf) if (s !== apiClass) lines.push(`export type ${s.name}`);
  for (const [label, path] of Object.entries(entryPoints)) walkEntryPoint(label, path);
  return [...new Set(lines)].sort();
}
