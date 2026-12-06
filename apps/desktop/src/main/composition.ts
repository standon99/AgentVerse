import { randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import { createAgentRuntime } from '@agent-village/agents';
import { StandardBrainFactory } from '../core/director/brains.js';
import { DirectorService } from '../core/director/director-service.js';
import { systemClock, timerScheduler } from '../core/ports.js';
import { VillageController } from '../core/village-controller.js';
import { VillageCore } from '../core/village-core.js';
import { WorldService } from '../core/world/world-service.js';
import { DiskWorkspaceProvisioner } from './disk-workspace-provisioner.js';
import { ElectronSafeStorageEncryptor } from './electron-encryptor.js';
import { IpcRouter } from './ipc-router.js';
import { JsonFileDocumentStore } from './json-document-store.js';
import { JsonFileVillageStore } from './json-file-village-store.js';
import { EncryptedFileSecretStore } from './secret-store.js';
import { VillageWindow } from './village-window.js';

export interface CompositionOptions {
  /** Electron's per-user data directory. */
  readonly userDataDir: string;
  /** Directory containing the built main entry, used to find the preload and renderer files. */
  readonly mainDir: string;
  readonly devServerUrl: string | undefined;
  readonly platform: NodeJS.Platform;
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
    join(options.userDataDir, 'credentials', 'anthropic-api-key.bin'),
  );
  // The only read path for the key. It goes to the agent runtime and the director's cloud brain,
  // which both read it per request, and nowhere else.
  const getApiKey = (): Promise<string | undefined> => secrets.getApiKey();

  const runtime = createAgentRuntime({
    dataDir: join(options.userDataDir, 'agents'),
    // The key file, villager list, world and journals all live here. Workspaces do too, and the
    // runtime exempts each villager's own workspace.
    protectedDirs: [options.userDataDir],
    getApiKey,
  });

  const controller = new VillageController({
    store: new JsonFileVillageStore(options.userDataDir),
    runtime,
    credentials: secrets,
    workspaces: new DiskWorkspaceProvisioner(options.userDataDir),
    clock: systemClock,
    newId: () => randomUUID(),
    reportError,
  });

  const world = new WorldService({
    store: document('world.json'),
    scheduler: timerScheduler,
    now: () => Date.now(),
    newSeed: () => randomInt(1, 2 ** 31 - 1),
    reportError,
    log,
  });

  const director = new DirectorService({
    store: document('director.json'),
    brains: new StandardBrainFactory(getApiKey),
    now: () => Date.now(),
    scheduler: timerScheduler,
    reportError,
  });

  const core = new VillageCore({ controller, world, director });

  const window = new VillageWindow({
    preloadPath: join(options.mainDir, '../preload/index.cjs'),
    rendererDir: join(options.mainDir, '../renderer'),
    devServerUrl: options.devServerUrl,
    onVisibilityChange: (visible) => core.setHostVisible(visible),
  });

  const router = new IpcRouter(ipcMain, core, window);
  router.register();
  await core.start();
  window.open();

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
