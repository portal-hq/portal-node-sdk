// Writes package.json's version into src/version.ts, which the User-Agent reads. Runs after `changeset version`.
import fs from 'node:fs';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
fs.writeFileSync(new URL('../src/version.ts', import.meta.url), `// Written by scripts/sync-version.mjs from package.json. Do not edit.\nexport const version = '${version}';\n`);
console.log(`src/version.ts: ${version}`);
