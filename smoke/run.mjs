// Imports the built package on one runtime and runs smoke/scenario.mjs against a local mock server.
//   npm run build && node smoke/run.mjs <node|bun|deno|workerd>
// Node, Bun and Deno run the runtime binary on PATH. Workers runs in workerd through Miniflare, after an esbuild
// bundle for a neutral platform, so a Node built-in in the package fails the bundle.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const runtime = process.argv[2];
if (!['node', 'bun', 'deno', 'workerd'].includes(runtime)) {
  console.error('usage: node smoke/run.mjs <node|bun|deno|workerd>');
  process.exit(2);
}
const root = path.resolve(import.meta.dirname, '..');
if (!fs.existsSync(path.join(root, 'dist'))) {
  console.error('smoke: no dist/; run `npm run build` first');
  process.exit(1);
}

// Install the packed package into a scratch app, as a customer would get it from npm.
const app = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-node-smoke-'));
const tarball = execFileSync('npm', ['pack', '--silent', '--pack-destination', app], { cwd: root, encoding: 'utf8' }).trim().split('\n').at(-1);
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies: { '@portal-hq/server': `file:./${tarball}` } }));
execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund'], { cwd: app, stdio: 'inherit' });
for (const f of ['scenario.mjs', 'main.mjs', 'worker.mjs']) fs.copyFileSync(path.join(import.meta.dirname, f), path.join(app, f));

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/v3/custodians/me/clients/client-1') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: 'client-1', authorization: req.headers.authorization, userAgent: req.headers['user-agent'] }));
  }
  if (req.method === 'POST' && req.url === '/api/v3/custodians/me/clients') {
    res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Authorization header is missing');
  }
  if (req.method === 'GET' && req.url === '/api/v3/custodians/me/clients') {
    const timer = setTimeout(() => res.end('{}'), 2_000);
    return res.on('close', () => clearTimeout(timer));
  }
  res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/api/v3`;

let failed = false;
try {
  if (runtime === 'workerd') await runWorkerd();
  else await runBinary();
  console.log(`smoke (${runtime}): ok`);
} catch (e) {
  failed = true;
  console.error(`smoke (${runtime}): failed\n${e?.stack ?? e}`);
} finally {
  server.close();
  server.closeAllConnections();
  fs.rmSync(app, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

async function runBinary() {
  const args = { node: ['main.mjs', baseUrl], bun: ['main.mjs', baseUrl], deno: ['run', '--allow-net', '--allow-read', 'main.mjs', baseUrl] }[runtime];
  const child = spawn(runtime, args, { cwd: app, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => child.on('exit', resolve).on('error', reject));
  if (code !== 0) throw new Error(`${runtime} exited with ${code}`);
}

async function runWorkerd() {
  const { build } = await import('esbuild');
  const { Miniflare } = await import('miniflare');
  const out = await build({
    entryPoints: [path.join(app, 'worker.mjs')],
    absWorkingDir: app,
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    conditions: ['workerd', 'worker'],
    logLevel: 'silent',
  });
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'smoke',
          compatibilityDate: '2026-07-30',
          manifest: { mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm', contents: out.outputFiles[0].text } } },
        },
      },
    ],
  });
  try {
    const res = await mf.dispatchFetch(`http://smoke/?baseUrl=${encodeURIComponent(baseUrl)}`);
    const body = await res.text();
    if (res.status !== 200) throw new Error(body);
    console.log(body);
  } finally {
    await mf.dispose();
  }
}
