import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { publicCoreRevision } from './scripts/public-core-revision.mjs';

const source = fileURLToPath(new URL('.', import.meta.url));

// On Windows one folder can have several names, in full, shortened like RUNNER~1 or through a link.
const sameFolder = (left: string, right: string) => {
  try { return realpathSync.native(left) === realpathSync.native(right); } catch { return false; }
};

export default defineConfig({
  plugins: [react(), {
    name: 'branchloom-core-revision',
    config({ root }, { command }) {
      // Reusing this config to bundle a different renderer must not label it with this checkout's commit.
      const ownBuild = command === 'build' && root && sameFolder(root, resolve(source, 'src/renderer'));
      return { define: { __BRANCHLOOM_CORE_REVISION__: JSON.stringify(ownBuild ? publicCoreRevision(source) : null) },
        // The leading slash stands for Vite's own root, whichever name this folder was opened by.
        ...(ownBuild && { build: { rollupOptions: { input: ['/index.html', '/question.html', '/feedback.html'] } } }) };
    },
  }],
  root: 'src/renderer',
  // Electron opens the production build with file://, so assets must resolve
  // relative to index.html instead of the filesystem root.
  base: './',
  build: { outDir: '../../dist/renderer', emptyOutDir: true },
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
});
