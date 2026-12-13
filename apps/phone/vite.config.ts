import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { cspPlugin } from '../desktop/tooling/csp-plugin.js';

/**
 * Builds the phone and tablet page. The view and the core come from apps/desktop by import; this
 * package adds only the bridge, the storage and the touch-screen styles.
 */
export default defineConfig({
  root: resolve(import.meta.dirname, 'src'),
  publicDir: resolve(import.meta.dirname, '../../assets'),
  plugins: [cspPlugin()],
  server: { port: 5274, strictPort: true, host: 'localhost' },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'safari17',
    // Never inline small files as data: URLs; the strict CSP only allows the app's own files.
    assetsInlineLimit: 0,
  },
});
