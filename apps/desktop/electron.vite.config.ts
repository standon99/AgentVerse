import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import { cspPlugin } from './tooling/csp-plugin.js';

/*
 * What is bundled and what is loaded at run time follows this package's package.json:
 * - `dependencies` holds only what the built app loads from node_modules at run time, which is
 *   the Agent SDK. electron-vite leaves every entry there external, and electron-builder copies
 *   exactly those (with their own dependencies) into the packaged app.
 * - Everything else the app uses, the workspace packages included (they export TypeScript
 *   source), is a dev dependency, so it is bundled into the build and not shipped separately.
 */

const rendererRoot = resolve(import.meta.dirname, 'src/renderer');
/**
 * The approved art, the recorded sounds and their manifest. Served as the page's public folder:
 * at the site root while developing, and copied whole next to the built page, so the view loads
 * them with the same relative URLs everywhere (`manifest.json`, `characters/...`, `world/...`,
 * `audio/...`). CREDITS.md travels with them.
 */
const assetsDir = resolve(import.meta.dirname, '../../assets');

// electron-vite only reads a default export from its config file.
export default defineConfig({
  main: {
    // The Agent SDK stays external (it is in `dependencies`): it finds its native Claude Code
    // binary relative to its own install location, so it must stay a real package on disk.
    build: {},
  },
  preload: {
    build: {
      // A sandboxed preload cannot load anything but `electron` at run time. It imports only
      // the IPC channel names from the protocol package, a dev dependency, so they are bundled.
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') },
        // Sandboxed preload scripts must be CommonJS; this package is "type": "module", so
        // the file gets the .cjs extension to say so explicitly.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: rendererRoot,
    publicDir: assetsDir,
    plugins: [cspPlugin()],
    build: {
      // Never inline small files as data: URLs; the strict CSP only allows the app's own files.
      assetsInlineLimit: 0,
      rolldownOptions: { input: resolve(rendererRoot, 'index.html') },
    },
  },
});
