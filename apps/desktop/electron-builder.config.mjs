// Packaging for AgentVerse: a local app for running on your own machine, unsigned on Windows
// and Linux, ad-hoc signed on macOS. Not for distribution: no installer, no notarisation, no
// auto-update. Run `npm run package` from the repository root; it builds first and writes to
// apps/desktop/release/.
// Reference: https://www.electron.build/configuration (electron-builder 26). The option
// descriptions are also in node_modules/app-builder-lib/scheme.json.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** @type {import('electron-builder').Configuration} */
export default {
  appId: 'io.github.standon99.agentverse',
  // The same name as `productName` in package.json, which Electron uses as the app's name in
  // development too, so both share the safeStorage (Keychain) entry.
  productName: 'AgentVerse',

  // npm workspaces hoist Electron to the repository root, where electron-builder does not look,
  // so it is told the exact version that `npm install` put there: the one `npm run dev` uses.
  electronVersion: require('electron/package.json').version,

  directories: { output: 'release' },

  // Only the built app. electron-builder adds package.json and the production `dependencies`
  // (the Agent SDK and its platform binary package) itself. Dev dependencies, which include
  // everything bundled into `out`, are never copied. `out/renderer` holds the art and the
  // recorded sounds (`audio/*.ogg`, `*.mp3`, `*.wav`) copied from assets/; no pattern here
  // leaves any of them out.
  files: ['out/**/*', '!out/**/*.map'],

  // No native Node modules to rebuild.
  npmRebuild: false,

  // Claude Code is a native executable in the SDK's per-platform package. A program cannot be
  // started from inside the asar archive, so those packages stay unpacked in
  // app.asar.unpacked, and the main process passes that path to the SDK
  // (src/main/claude-executable.ts). Only the package `npm install` put on the build machine
  // exists, so each build carries its own platform's binary.
  asarUnpack: ['node_modules/@anthropic-ai/claude-agent-sdk-*/**'],

  // Never upload anything anywhere.
  publish: null,

  // Platform icons are pre-built so the pixel art stays sharp.
  win: {
    icon: '../../assets/app-icon/icon.ico',
    // release/win-unpacked is always produced; the zip is a portable copy of it.
    target: ['zip'],
    // No certificate: the executable is left unsigned (its name and version are still set).
    signExecutable: false,
  },

  mac: {
    icon: '../../assets/app-icon/icon.icns',
    // release/mac-<arch>/AgentVerse.app plus a zip of it, for the architecture of the Node
    // that runs the build (arm64 on Apple silicon, unless Node runs under Rosetta).
    target: ['zip'],
    category: 'public.app-category.entertainment',
    // Ad-hoc signature: no Apple Developer identity needed, and Apple silicon will not run
    // unsigned code. Hardened runtime is off because with an ad-hoc signature its library
    // validation rejects Electron's own frameworks, and it only matters for notarisation, which
    // this build does not do. So there is no entitlements file either.
    identity: '-',
    hardenedRuntime: false,
    notarize: false,
  },

  linux: {
    icon: '../../assets/app-icon/icon.png',
    // release/linux-unpacked is enough for local use. Storing an API key needs a running keyring
    // (GNOME Keyring or KWallet); without one the app refuses to store it.
    target: ['dir'],
    // Otherwise derived from the scoped npm package name.
    executableName: 'agentverse',
    category: 'Game',
  },
};
