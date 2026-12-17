// Writes package.json's version into src/version.ts, which the User-Agent reads, and into package-lock.json,
// which `changeset version` leaves behind. Runs after `changeset version`.
import fs from 'node:fs';

const read = (file) => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
const { version } = read('../package.json');

fs.writeFileSync(new URL('../src/version.ts', import.meta.url), `// Written by scripts/sync-version.mjs from package.json. Do not edit.\nexport const version = '${version}';\n`);

const lock = read('../package-lock.json');
lock.version = version;
lock.packages[''].version = version;
fs.writeFileSync(new URL('../package-lock.json', import.meta.url), `${JSON.stringify(lock, null, 2)}\n`);

console.log(`src/version.ts and package-lock.json: ${version}`);
