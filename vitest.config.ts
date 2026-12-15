import { defineConfig } from 'vitest/config';

// Tests import the package by name, as customers do; these resolve to the source instead of dist.
const src = (p: string) => new URL(`./src/${p}`, import.meta.url).pathname;

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@portal-hq\/server\/custodian-api$/, replacement: src('custodian-api/index.ts') },
      { find: /^@portal-hq\/server$/, replacement: src('index.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text', 'lcov'],
    },
  },
});
