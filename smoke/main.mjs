// Entry for Node, Bun and Deno: `<runtime> main.mjs <baseUrl>`.
import { scenario } from './scenario.mjs';

const baseUrl = globalThis.Deno ? globalThis.Deno.args[0] : process.argv[2];
await scenario(baseUrl);
console.log('smoke: ok');
