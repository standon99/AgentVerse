import type {
  AppBridge,
  CredentialStatus,
  HostUsageSample,
  ModelList,
  ModelListRequest,
  PerformanceMachine,
} from '@agentverse/protocol';
import { CLAUDE_MODEL_CHOICES, OPENAI_MODEL_CHOICES } from '@agentverse/protocol';
import { PreviewBrainFactory } from '../../desktop/src/core/director/brains.js';
import { DirectorService } from '../../desktop/src/core/director/director-service.js';
import { LibraryService } from '../../desktop/src/core/library/library-service.js';
import { VillageLibrary } from '../../desktop/src/core/library/village-library.js';
import { systemClock, timerScheduler, type CredentialManager, type Scheduler } from '../../desktop/src/core/ports.js';
import { VillageController } from '../../desktop/src/core/village-controller.js';
import { VillageCore, type VillageCoreDeps } from '../../desktop/src/core/village-core.js';
import { baseMaps } from '../../desktop/src/core/world/base-maps.js';
import { MapLibrary, type MapFiles } from '../../desktop/src/core/world/map-library.js';
import { WorldService } from '../../desktop/src/core/world/world-service.js';
import { browserTimer, SimulatedAgentRuntime } from '../../desktop/src/renderer/bridge/simulated-runtime.js';
import { FileDocumentStore, WorldFileStore } from './storage/document-stores.js';
import { FileMapLibrary } from './storage/map-files.js';
import type { TextFiles } from './storage/text-files.js';
import { FileVillageStore } from './storage/village-files.js';

export interface DeviceVillageOptions {
  readonly files: TextFiles;
  readonly appVersion: string;
  /** How maps are imported and exported. Without it those two commands say they were cancelled. */
  readonly mapFiles?: MapFiles;
  readonly scheduler?: Scheduler;
  readonly now?: () => number;
  readonly newSeed?: () => number;
  readonly reportError?: (message: string, error: unknown) => void;
  readonly log?: (message: string) => void;
}

/** Keys are not kept on the device yet, so every key field says so instead of pretending. */
const noCredentials: CredentialManager = {
  status: async () => NO_KEYS,
  save: async () => NO_KEYS,
  clear: async () => NO_KEYS,
};
const NO_KEYS: CredentialStatus = { anthropic: false, openai: false, encryptionAvailable: false };

/**
 * The village on a phone or tablet: the desktop app's own core, running in the page next to the
 * view and saved to files on the device. It is the view's `window.village`. Agents are simulated.
 */
export class DeviceVillage extends VillageCore implements AppBridge {
  private constructor(deps: VillageCoreDeps, private readonly worldService: WorldService) {
    super(deps);
  }

  /** Opens the saved village, or founds a new one, and starts it. */
  static async open(options: DeviceVillageOptions): Promise<DeviceVillage> {
    const { files } = options;
    const reportError = options.reportError ?? ((message: string, error: unknown) => console.error(message, error));
    const scheduler = options.scheduler ?? timerScheduler;
    const now = options.now ?? (() => Date.now());
    const newId = (): string => globalThis.crypto.randomUUID();
    const library = new VillageLibrary(
      new LibraryService({ store: new FileDocumentStore(files, 'library.json', reportError), clock: systemClock, newId, reportError }),
    );
    const world = new WorldService({
      store: new WorldFileStore(files, 'world.json', options.appVersion),
      scheduler,
      now,
      newSeed: options.newSeed ?? randomSeed,
      reportError,
      log: options.log ?? ((message) => console.info(`[village] ${message}`)),
    });
    const village = new DeviceVillage(
      {
        controller: new VillageController({
          store: new FileVillageStore(files),
          runtime: new SimulatedAgentRuntime(browserTimer, () => false, library.access),
          credentials: noCredentials,
          workspaces: { provision: async (id) => `/villagers/${id}/workspace` },
          clock: systemClock,
          newId,
          reportError,
          library,
        }),
        world,
        director: new DirectorService({
          store: new FileDocumentStore(files, 'director.json', reportError),
          brains: new PreviewBrainFactory(),
          now,
          scheduler,
          reportError,
        }),
        imports: { provider: 'simulated' },
        library,
        maps: new MapLibrary(world, new FileMapLibrary(files, reportError), options.mapFiles, baseMaps),
      },
      world,
    );
    await village.start();
    return village;
  }

  /**
   * The system may end the app at any moment once it is in the background, with no warning, so
   * leaving the screen saves the world then rather than at the next regular save.
   */
  override async setViewVisible(visible: boolean): Promise<void> {
    await super.setViewVisible(visible);
    if (!visible) await this.worldService.saveNow();
  }

  async listModels({ provider }: ModelListRequest): Promise<ModelList> {
    const models = provider === 'claude' ? CLAUDE_MODEL_CHOICES : provider === 'openai' ? OPENAI_MODEL_CHOICES : [];
    return { models, status: 'Villagers on this device are simulated for now.' };
  }

  async getPerformanceMachine(): Promise<PerformanceMachine> {
    const processors = globalThis.navigator?.hardwareConcurrency;
    return processors === undefined ? {} : { processors };
  }

  onPerformanceMachine(_listener: (machine: PerformanceMachine) => void): () => void {
    return () => undefined;
  }

  // A page cannot read its own processor and memory use, so the performance menu has no samples.
  async startUsage(): Promise<void> {}

  async stopUsage(): Promise<void> {}

  onUsageSample(_listener: (sample: HostUsageSample) => void): () => void {
    return () => undefined;
  }
}

function randomSeed(): number {
  return (globalThis.crypto.getRandomValues(new Uint32Array(1))[0]! % (2 ** 31 - 2)) + 1;
}
