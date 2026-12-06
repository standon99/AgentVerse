import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { cspPlugin } from './tooling/csp-plugin.js';

/**
 * Serves only the village view in an ordinary browser. With no `window.village` from a
 * preload script, the view falls back to its in-page simulated bridge, so every interaction
 * can be exercised without Electron or an API key.
 */
// Vite only reads a default export from its config file.
export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  // The art and its manifest, served at the site root as in the desktop app (see electron.vite.config.ts).
  publicDir: resolve(import.meta.dirname, '../../assets'),
  plugins: [cspPlugin()],
  server: {
    port: 5273,
    strictPort: true,
    host: 'localhost',
  },
});
