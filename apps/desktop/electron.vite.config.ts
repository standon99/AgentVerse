import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import { cspPlugin } from './tooling/csp-plugin.js';

/**
 * Workspace packages export TypeScript source, so they must be bundled into each build rather
 * than left for Node to load at run time. electron-vite externalises every entry in this
 * package's `dependencies` by default, hence the explicit exclusions.
 */
const workspacePackages = ['@agent-village/protocol', '@agent-village/agents', '@agent-village/sim', '@agent-village/director'];

const rendererRoot = resolve(import.meta.dirname, 'src/renderer');
/**
 * The approved art and its manifest. Served as the page's public folder: at the site root while
 * developing, and copied next to the built page, so the view loads it with the same relative
 * URLs everywhere (`manifest.json`, `characters/...`, `world/...`). CREDITS.md travels with it.
 */
const assetsDir = resolve(import.meta.dirname, '../../assets');

// electron-vite only reads a default export from its config file.
export default defineConfig({
  main: {
    build: {
      externalizeDeps: {
        exclude: workspacePackages,
        // The Agent SDK ships a native binary and resolves files relative to its own install
        // location, so it must stay a real package on disk. It is a dependency of the agents
        // package rather than of this one, so it has to be listed explicitly.
        include: ['@anthropic-ai/claude-agent-sdk'],
      },
    },
  },
  preload: {
    build: {
      // A sandboxed preload cannot load anything but `electron` at run time, so everything
      // else (the IPC channel names) is bundled in.
      externalizeDeps: { exclude: workspacePackages },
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
