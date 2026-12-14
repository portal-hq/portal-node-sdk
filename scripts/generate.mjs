// Generates one API's client from its OpenAPI spec: openapi-typescript writes the types, the templates below write
// one method per operation, named from the API's name map.
//   node scripts/generate.mjs custodian-api
// reads specs/custodian-api.yaml and sdk-names/custodian-api.yaml, and writes src/custodian-api/generated/.
import fs from 'node:fs';
import path from 'node:path';
import openapiTS, { astToString } from 'openapi-typescript';
import { parse } from 'yaml';

const api = process.argv[2];
if (!api) {
  console.error('usage: node scripts/generate.mjs <api>   (for example custodian-api)');
  process.exit(2);
}
const root = path.resolve(import.meta.dirname, '..');
const specPath = path.join(root, 'specs', `${api}.yaml`);
const namesPath = path.join(root, 'sdk-names', `${api}.yaml`);
const outDir = path.join(root, 'src', api, 'generated');
const className = api.split('-').map((s) => s[0].toUpperCase() + s.slice(1)).join('');
const rel = (p) => path.relative(root, p);

const spec = parse(fs.readFileSync(specPath, 'utf8'));
const names = parse(fs.readFileSync(namesPath, 'utf8')) ?? {};

const deref = (o) => (o?.$ref ? o.$ref.split('/').slice(1).reduce((a, k) => a[k], spec) : o);
const pascal = (s) => s[0].toUpperCase() + s.slice(1);
const camel = (s) => s.toLowerCase().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const schemes = spec.components?.securitySchemes ?? {};
const toScheme = (name) => {
  const s = schemes[name];
  if (s?.type === 'http' && s.scheme === 'bearer') return { scheme: name, type: 'bearer' };
  if (s?.type === 'apiKey' && s.in === 'header') return { scheme: name, type: 'header', name: s.name };
  throw new Error(`unsupported security scheme: ${name}`);
};
const serverUrl = spec.servers?.[0]?.url ?? '';
const doc = (op, pad) => {
  const text = [op.summary, '', ...(op.description ?? '').trim().split('\n')];
  if (op.deprecated) text.push('', '@deprecated');
  return [`${pad}/**`, ...text.map((l) => `${pad} * ${(l ?? '').replaceAll('*/', '*\\/')}`.trimEnd()), `${pad} */`].join('\n');
};

// `chain` path parameters list their supported chains in the description (`- \`ethereum\` (\`eip155:1\`)`). They become a
// `Chain` union for autocomplete, plus `(string & {})` so chains added later still compile.
const chains = new Set();
const chainIds = new Map(); // friendly name -> CAIP-2 ID
let usesChain = false;

const types = [];
const tree = {}; // SDK name segments -> leaf
const problems = [];
const seenKeys = new Set();
const seenNames = new Map();
let skipped = 0;
const used = new Set(); // schemas reachable from generated operations; only these are exported
const visited = new Set();
const collectRefs = (node) => {
  if (Array.isArray(node)) return node.forEach(collectRefs);
  if (!node || typeof node !== 'object') return;
  if (typeof node.$ref === 'string' && !visited.has(node.$ref)) {
    visited.add(node.$ref);
    const schema = node.$ref.match(/^#\/components\/schemas\/(.+)$/)?.[1];
    if (schema) used.add(schema);
    collectRefs(deref(node));
  }
  for (const v of Object.values(node)) collectRefs(v);
};
for (const [urlPath, item] of Object.entries(spec.paths)) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const op = item[method];
    if (!op) continue;
    const id = op.operationId;
    const key = `${method.toUpperCase()} ${urlPath}`;
    seenKeys.add(key);
    const entry = names[key];
    if (entry && typeof entry === 'object' && 'skip' in entry) {
      skipped++;
      continue;
    }
    if (typeof entry !== 'string' || !entry) {
      problems.push(`no SDK name for ${key} (operationId ${id}): add it to ${rel(namesPath)}`);
      continue;
    }
    const sdkName = entry;
    collectRefs([item.parameters, op.parameters, op.requestBody, op.responses]);
    if (seenNames.has(sdkName)) problems.push(`SDK name ${sdkName} used twice: ${seenNames.get(sdkName)} and ${key}`);
    seenNames.set(sdkName, key);
    const typeBase = sdkName.split('.').map(pascal).join('');
    const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(deref);
    const pathParams = params.filter((p) => p.in === 'path').map((p) => p.name);
    const query = params.filter((p) => p.in === 'query').map((p) => p.name);
    const headers = Object.fromEntries(params.filter((p) => p.in === 'header').map((p) => [camel(p.name), p.name]));

    // Spread an object body into the request; keep unions (oneOf) and colliding names under `body`.
    const bodySchema = deref(deref(op.requestBody)?.content?.['application/json']?.schema);
    const bodyProps = bodySchema?.type === 'object' ? Object.keys(bodySchema.properties ?? {}) : null;
    const taken = new Set([...pathParams, ...query, ...Object.keys(headers)]);
    const body = !bodySchema ? 'none' : bodyProps && !bodyProps.some((p) => taken.has(p)) ? 'flat' : 'key';

    const Op = `operations['${id}']`;
    const headerType = Object.keys(headers).length
      ? ` & { ${Object.entries(headers).map(([k, h]) => `${k}?: NonNullable<${Op}['parameters']['header']>['${h}']`).join('; ')} }`
      : '';
    const chainParam = params.find((p) => p.in === 'path' && p.name === 'chain');
    if (chainParam) {
      usesChain = true;
      for (const [, name, id] of (chainParam.description ?? '').matchAll(/^- `([^`]+)` \(`([^`]+)`\)/gm)) {
        chains.add(name).add(id);
        chainIds.set(name, id);
      }
    }
    const pathType = chainParam ? `Omit<PathParams<${Op}>, 'chain'> & { chain: Chain }` : `PathParams<${Op}>`;
    const reqParts = [pathType, `QueryParams<${Op}>`, body === 'flat' ? `FlatBody<${Op}>` : body === 'key' ? `KeyBody<${Op}>` : null].filter(Boolean);
    types.push(`export type ${typeBase}Params = Req<${reqParts.join(' & ')}${headerType}>;`);
    types.push(`export type ${typeBase}Result = Res<${Op}>;`);

    // A request with nothing required (an empty body, optional query) can be omitted.
    const required =
      params.some((p) => p.in === 'path' || (p.required && p.in === 'query')) ||
      (body === 'key' && deref(op.requestBody)?.required) ||
      (body === 'flat' && (bodySchema.required?.length ?? 0) > 0);
    const security = (op.security ?? spec.security ?? []).map((req) => Object.keys(req).map(toScheme));
    const descriptor = JSON.stringify({ method: method.toUpperCase(), path: urlPath, pathParams, query, headers, body, security });
    const signature = `(req: ${typeBase}Params${required ? '' : ` = {} as ${typeBase}Params`}, opts?: CallOptions): Promise<${typeBase}Result>`;
    const segs = sdkName.split('.');
    let node = tree;
    for (const seg of segs.slice(0, -1)) node = node[seg] ??= {};
    node[segs.at(-1)] = { leaf: true, op, signature, descriptor };
  }
}

for (const [key, entry] of Object.entries(names)) {
  if (seenKeys.has(key)) continue;
  const what = typeof entry === 'string' ? entry : `skipped: ${entry?.skip}`;
  problems.push(`${key} (${what}) is in the name map but not in the spec: removed, or its path or method changed`);
}
if (usesChain && !chains.size) problems.push('no supported chains found in the `chain` parameter description');
if (problems.length) {
  console.error(`${api}: generation stopped\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}

const schemaNames = Object.keys(spec.components?.schemas ?? {}).filter((n) => used.has(n));
const chainType = usesChain
  ? [
      `/** A chain's friendly name or CAIP-2 ID. Any other string is accepted too. */\nexport type Chain = ${[...chains].map((c) => JSON.stringify(c)).join(' | ')} | (string & {});`,
      `/** Each documented chain's friendly name and its CAIP-2 ID. */\nexport type ChainIds = { ${[...chainIds].map(([n, id]) => `${JSON.stringify(n)}: ${JSON.stringify(id)}`).join('; ')} };`,
    ]
  : [];
const clash = [...types, ...chainType].map((t) => t.split('\n').at(-1).split(' ')[2]).filter((n) => schemaNames.includes(n));
if (clash.length) {
  console.error(`${api}: generation stopped\n  - operation types clash with schema names: ${clash.join(', ')}`);
  process.exit(1);
}

// Namespaces become object fields of arrow functions, so `client.integrations.due.createWebhookEndpoint` keeps `this`.
const call = (v) => `request(this.#config, ${v.descriptor}, req as Record<string, unknown>, opts)`;
const emit = (node, pad) =>
  Object.entries(node)
    .map(([k, v]) => (v.leaf ? `${doc(v.op, pad)}\n${pad}${k}: ${v.signature} =>\n${pad}  ${call(v)},` : `${pad}${k}: {\n${emit(v, pad + '  ')}\n${pad}},`))
    .join('\n');
const members = Object.entries(tree).map(([k, v]) =>
  v.leaf ? `${doc(v.op, '  ')}\n  readonly ${k} = ${v.signature} =>\n    ${call(v)};` : `  readonly ${k} = {\n${emit(v, '    ')}\n  };`,
);

const header = `// Generated by scripts/generate.mjs from ${rel(specPath)} and ${rel(namesPath)}. Do not edit.`;
fs.mkdirSync(outDir, { recursive: true });
// The types cover only generated operations and what they reference, so skipped operations never ship.
const published = structuredClone(spec);
for (const [urlPath, item] of Object.entries(published.paths)) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    if (item[method] && typeof names[`${method.toUpperCase()} ${urlPath}`] !== 'string') delete item[method];
  }
  if (!['get', 'post', 'put', 'patch', 'delete'].some((m) => item[m])) delete published.paths[urlPath];
}
for (const [kind, entries] of Object.entries(published.components ?? {})) {
  if (kind === 'securitySchemes') continue;
  for (const name of Object.keys(entries)) if (!visited.has(`#/components/${kind}/${name}`)) delete entries[name];
}
delete published.tags;
const ast = await openapiTS(published);
fs.writeFileSync(path.join(outDir, 'schema.ts'), `${header}\n${astToString(ast)}`);
fs.writeFileSync(
  path.join(outDir, `${api}.ts`),
  `${header}
import type { components, operations } from './schema.js';
import { request, type ApiConfig, type CallOptions } from '../../runtime.js';
import type { FlatBody, KeyBody, PathParams, QueryParams, Req, Res } from '../../types.js';

${schemaNames.map((n) => `export type ${n} = components['schemas']['${n}'];`).join('\n')}

${[...chainType, ...types].join('\n')}

export class ${className} {
  readonly #config: ApiConfig;
  constructor(config: Omit<ApiConfig, 'baseUrl'> & { baseUrl?: string | undefined }) {
    this.#config = { ...config, baseUrl: config.baseUrl ?? ${JSON.stringify(serverUrl)} };
  }

${members.join('\n\n')}
}
`,
);
const namespaces = Object.values(tree).filter((v) => !v.leaf).length;
console.log(`${api}: ${seenNames.size} operations, ${skipped} skipped, ${namespaces} namespace(s), ${schemaNames.length} schemas -> ${rel(outDir)}`);
