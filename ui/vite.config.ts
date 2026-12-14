import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

// Release version is injected at build time from package.json, which
// `node scripts/version.mjs` keeps in sync with the repo-root VERSION file.
// package.json is always inside the Docker build context, VERSION may not be.
const pkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as { version: string };
const commit = (process.env.VITE_GIT_SHA ?? process.env.SOURCE_COMMIT ?? process.env.GITHUB_SHA ?? '').slice(0, 7);

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __APP_COMMIT__: JSON.stringify(commit),
  },
  resolve: {
    alias: {
      '@comeup/domain': path.resolve(rootDir, '../shared/domain/src/index.ts'),
    },
  },
  server: {
    port: 3000,
  },
  preview: {
    port: 3000,
  },
});
