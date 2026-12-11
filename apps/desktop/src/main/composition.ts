import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app, ipcMain } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { DiskMapLibrary } from './disk-map-library.js';
import { WorldDocumentStore, writeJsonAtomically } from './world-document-store.js';
import { baseMaps } from '../core/world/base-maps.js';
import { MapLibrary, type MapFiles } from '../core/world/map-library.js';
import { createAgentRuntime, LocalAgentProvider, OpenAiAgentProvider } from '@agentverse/agents';
import { StandardBrainFactory } from '../core/director/brains.js';
import { DirectorService } from '../core/director/director-service.js';
import { LibraryService } from '../core/library/library-service.js';
import { VillageLibrary } from '../core/library/village-library.js';
import { systemClock, timerScheduler } from '../core/ports.js';
import { VillageController } from '../core/village-controller.js';
import { VillageCore } from '../core/village-core.js';
import { WorldService } from '../core/world/world-service.js';
import { windowIconPath } from './app-path.js';
import { ClaudeCodeSessionSource, ClaudeConfigFolder, claudeConfigDir, isExistingFolder } from './chat-import/claude-code-sessions.js';
import { ClaudeExportFiles } from './chat-import/claude-export-files.js';
import { nodeAppFileWriter, nodeReadOnlyFiles } from './chat-import/read-only-files.js';
import { findUnpackedClaudeExecutable } from './claude-executable.js';
import { DiskWorkspaceProvisioner } from './disk-workspace-provisioner.js';
import { ElectronSafeStorageEncryptor } from './electron-encryptor.js';
import { ModelCatalogue } from './model-catalogue.js';
import { IpcRouter } from './ipc-router.js';
import { performanceMachine } from './performance-machine.js';
import { createElectronUsageSampler } from './usage/electron-usage.js';
import { JsonFileDocumentStore } from './json-document-store.js';
import { JsonFileVillageStore, safeSegment } from './json-file-village-store.js';
import { EncryptedFileSecretStore } from './secret-store.js';
import { VillageWindow } from './village-window.js';

export interface CompositionOptions {
  /** Electron's per-user data directory. */
  readonly userDataDir: string;
  /** Directory containing the built main entry, used to find the preload and renderer files. */
  readonly mainDir: string;
  readonly devServerUrl: string | undefined;
  readonly platform: NodeJS.Platform;
  /** True in a packaged app (Electron's `app.isPackaged`), false when run from the repository. */
  readonly packaged: boolean;
}

export interface VillageApp {
  readonly window: VillageWindow;
  /** Stops the core and the agent runtime, saving the world and the director. Safe to call once, at quit. */
  shutdown(): Promise<void>;
}

/**
 * The composition root: the only place that creates concrete objects and the only importer of
 * the agents package. Everything else depends on interfaces.
 */
export async function composeVillageApp(options: CompositionOptions): Promise<VillageApp> {
  const reportError = (message: string, error: unknown): void => console.error(message, error);
  const log = (message: string): void => console.info(`[village] ${message}`);
  const document = (name: string): JsonFileDocumentStore => new JsonFileDocumentStore(join(options.userDataDir, name), reportError);

  const secrets = new EncryptedFileSecretStore(
    new ElectronSafeStorageEncryptor(options.platform),
    {
      anthropic: join(options.userDataDir, 'credentials', 'anthropic-api-key.bin'),
      openai: join(options.userDataDir, 'credentials', 'openai-api-key.bin'),
    },
  );
  // The only read path for the keys. Agent turns, the director and model listing read them
  // in the main process, per request.
  const getApiKey = (): Promise<string | undefined> => secrets.getApiKey('anthropic');
  const getOpenAiKey = (): Promise<string | undefined> => secrets.getApiKey('openai');
  const models = new ModelCatalogue((provider) => secrets.getApiKey(provider));

  // Unpackaged, the SDK finds Claude Code itself; packaged, it has to be told (see below).
  const claudeExecutablePath = options.packaged ? packagedClaudeExecutable(options.platform, reportError) : undefined;
  if (claudeExecutablePath !== undefined) {
    log(`Claude Code: ${claudeExecutablePath}`);
  }

  // The village library's facts, shared by the villagers who share library facts.
  const library = new VillageLibrary(new LibraryService({ store: document('library.json'), clock: systemClock, newId: () => randomUUID(), reportError }));

  const agentsDir = join(options.userDataDir, 'agents');
  const runtime = createAgentRuntime({
    dataDir: agentsDir,
    // The key file, villager list, world and journals all live here. Workspaces do too, and the
    // runtime exempts each villager's own workspace.
    protectedDirs: [options.userDataDir],
    getApiKey,
    ...(claudeExecutablePath !== undefined ? { claudeExecutablePath } : {}),
    library: library.access,
  }, [new LocalAgentProvider({
    fetch: globalThis.fetch,
    storeFor: (id) => document(join('villagers', safeSegment(id), 'local-conversation.json')),
  }), new OpenAiAgentProvider({
    fetch: globalThis.fetch,
    getApiKey: getOpenAiKey,
    storeFor: (id) => document(join('villagers', safeSegment(id), 'openai-conversation.json')),
  })]);

  const controller = new VillageController({
    store: new JsonFileVillageStore(options.userDataDir),
    runtime,
    credentials: {
      status: () => secrets.status(),
      save: async (provider, key) => {
        const status = await secrets.save(provider, key);
        models.invalidate(provider);
        return status;
      },
      clear: async (provider) => {
        const status = await secrets.clear(provider);
        models.invalidate(provider);
        return status;
      },
    },
    workspaces: new DiskWorkspaceProvisioner(options.userDataDir),
    clock: systemClock,
    newId: () => randomUUID(),
    reportError,
    library,
  });

  let recoveryNotice: string | undefined;
  const world = new WorldService({
    store: new WorldDocumentStore(join(options.userDataDir, 'world.json'), app.getVersion()),
    recoveryNotice: (message) => { recoveryNotice = message; },
    scheduler: timerScheduler,
    now: () => Date.now(),
    newSeed: () => randomInt(1, 2 ** 31 - 1),
    reportError,
    log,
  });

  const director = new DirectorService({
    store: document('director.json'),
    brains: new StandardBrainFactory(getApiKey, getOpenAiKey),
    now: () => Date.now(),
    scheduler: timerScheduler,
    reportError,
  });

  // Importing chats reads only session transcripts in the user's Claude Code folder (see
  // ClaudeConfigFolder) and the export file the user picks; it needs no key and reads none.
  const userClaudeConfig = claudeConfigDir(process.env, homedir());
  const claudeCode = new ClaudeCodeSessionSource({
    folder: new ClaudeConfigFolder(nodeReadOnlyFiles, userClaudeConfig),
    isFolder: isExistingFolder,
    protectedDirs: [userClaudeConfig, options.userDataDir],
    // Where the Claude provider's own Claude Code keeps sessions (its config folder), so a copy there can be resumed.
    appConfigDir: join(agentsDir, 'claude-config'),
    writer: nodeAppFileWriter,
  });
  const exports = new ClaudeExportFiles({
    choose: () => window.chooseFile('Choose conversations.json from your claude.ai export', [
      { name: 'claude.ai export (conversations.json)', extensions: ['json', 'zip'] },
      { name: 'All files', extensions: ['*'] },
    ]),
    refuseInside: [userClaudeConfig],
  });

  const mapFilters = [{ name: 'AgentVerse map', extensions: ['json'] }];
  const extension = '.agentverse-map.json';
  const mapFiles: MapFiles = {
    async open() {
      const file = await window.chooseFile('Import an AgentVerse map', mapFilters);
      return file === undefined ? undefined : readFile(file, 'utf8');
    },
    async save(name, text) {
      const safeName = name.replace(/[^\p{L}\p{N} _-]/gu, '_').slice(0, 80);
      const file = await window.chooseSaveFile('Export an AgentVerse map', 'Map - ' + safeName + extension, mapFilters);
      if (!file) return false;
      if (file.toLowerCase().endsWith(extension)) await writeJsonAtomically(file, JSON.parse(text));
      else await writeFile(file.replace(/\.json$/i, '') + extension, text, { encoding: 'utf8', flag: 'wx' });
      return true;
    },
  };
  const maps = new MapLibrary(world, new DiskMapLibrary(join(options.userDataDir, 'maps'), reportError), mapFiles, baseMaps);
  const core = new VillageCore({ controller, world, director, imports: { claudeCode, exports, provider: 'claude' }, library, maps });

  const usage = createElectronUsageSampler(options.platform, () => runtime.claudeProcessIds());
  const window = new VillageWindow({
    preloadPath: join(options.mainDir, '../preload/index.cjs'),
    rendererDir: join(options.mainDir, '../renderer'),
    iconPath: windowIconPath(options.mainDir, options.devServerUrl),
    devServerUrl: options.devServerUrl,
    onVisibilityChange: (visible) => core.setHostVisible(visible),
    onClosed: () => {
      usage.stop();
      void core.clearClaudeExport();
    },
  });

  const router = new IpcRouter(ipcMain, core, window, performanceMachine, usage, (request) => models.list(request));
  router.register();
  await core.start();
  window.open();
  if (recoveryNotice) void window.showNotice(recoveryNotice).catch((error: unknown) => reportError('Could not show the world recovery notice', error));

  return {
    window,
    async shutdown() {
      router.dispose();
      await core.stop();
      await runtime.dispose();
      log('Village stopped; world and director saved.');
    },
  };
}

/**
 * A packaged app must start Claude Code from the unpacked copy beside the app archive; see
 * claude-executable.ts. When it is missing, Claude villagers fail with the SDK's own "binary not
 * found" message, and the simulated agent and everything else keep working.
 */
function packagedClaudeExecutable(platform: NodeJS.Platform, reportError: (message: string, error: unknown) => void): string | undefined {
  const found = findUnpackedClaudeExecutable({
    platform,
    arch: process.arch,
    resolve: createRequire(import.meta.url).resolve,
    exists: existsSync,
  });
  if (found === undefined) {
    reportError('Claude Code binary not found in the packaged app for', `${platform}-${process.arch}`);
  }
  return found;
}
