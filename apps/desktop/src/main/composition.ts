import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ipcMain } from 'electron';
import { createAgentRuntime } from '@agent-village/agents';
import { systemClock } from '../core/ports.js';
import { VillageController } from '../core/village-controller.js';
import { DiskWorkspaceProvisioner } from './disk-workspace-provisioner.js';
import { ElectronSafeStorageEncryptor } from './electron-encryptor.js';
import { IpcRouter } from './ipc-router.js';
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
  /** Stops the controller and the agent runtime. Safe to call once, at quit. */
  shutdown(): Promise<void>;
}

/**
 * The composition root: the only place that creates concrete objects and the only importer of
 * the agents package. Everything else depends on interfaces.
 */
export async function composeVillageApp(options: CompositionOptions): Promise<VillageApp> {
  const secrets = new EncryptedFileSecretStore(
    new ElectronSafeStorageEncryptor(options.platform),
    join(options.userDataDir, 'credentials', 'anthropic-api-key.bin'),
  );

  const runtime = createAgentRuntime({
    dataDir: join(options.userDataDir, 'agents'),
    // The key file, villager list and journals all live here. Workspaces do too, and the
    // runtime exempts each villager's own workspace.
    protectedDirs: [options.userDataDir],
    // The only read path for the key. It goes to the runtime and nowhere else.
    getApiKey: () => secrets.getApiKey(),
  });

  const controller = new VillageController({
    store: new JsonFileVillageStore(options.userDataDir),
    runtime,
    credentials: secrets,
    workspaces: new DiskWorkspaceProvisioner(options.userDataDir),
    clock: systemClock,
    newId: () => randomUUID(),
    reportError: (message, error) => console.error(message, error),
  });

  const window = new VillageWindow({
    preloadPath: join(options.mainDir, '../preload/index.cjs'),
    indexHtmlPath: join(options.mainDir, '../renderer/index.html'),
    devServerUrl: options.devServerUrl,
  });

  const router = new IpcRouter(ipcMain, controller, window);
  router.register();
  await controller.start();
  window.open();

  return {
    window,
    async shutdown() {
      router.dispose();
      await controller.stop();
      await runtime.dispose();
    },
  };
}
