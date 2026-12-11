import { baseMaps } from '../../core/world/base-maps.js';
import { MapLibrary, MemoryMapLibrary } from '../../core/world/map-library.js';
import { previewMapFiles } from './preview-map-files.js';
import type {
  AgentEventListener,
  AnimalDropReply,
  AppBridge,
  HostUsageSample,
  PerformanceMachine,
  AppSnapshot,
  ClaudeCodeListing,
  CredentialStatus,
  KeyProvider,
  ModelList,
  ModelListRequest,
  DirectorCommand,
  DropReply,
  LibraryCommand,
  LibraryCommandReply,
  LibraryUpdate,
  LibraryView,
  EditReply,
  EditorPlacement,
  ExportListing,
  GameMode,
  ImportReply,
  ImportRequest,
  PickUpReply,
  PlaceableCatalogue,
  PlaceReply,
  PlacementPreviewReply,
  TilePoint,
  UndoReply,
  UndoState,
  DirectorView,
  JournalEntry,
  PermissionDecision,
  PermissionRequestId,
  ShareContextReply,
  VillagerChangeReply,
  VillagerId,
  VillagerPatch,
  VillagerProfile,
  TimeOfDayChoice,
  WeatherChoice,
  WorldIntentReply,
  WorldIntentRequest,
  WorldUpdate,
  WorldView,
} from '@agentverse/protocol';
import { CLAUDE_MODEL_CHOICES, OPENAI_MODEL_CHOICES } from '@agentverse/protocol';
import { World, type CustomKindDefinition } from '@agentverse/sim';
import { PreviewBrainFactory } from '../../core/director/brains.js';
import { DirectorService } from '../../core/director/director-service.js';
import { LibraryService } from '../../core/library/library-service.js';
import { VillageLibrary } from '../../core/library/village-library.js';
import type { CredentialManager } from '../../core/ports.js';
import { InMemoryDocumentStore, systemClock, timerScheduler } from '../../core/ports.js';
import { FIRST_VILLAGER, VillageController } from '../../core/village-controller.js';
import { VillageCore } from '../../core/village-core.js';
import { InMemoryVillageStore } from '../../core/village-store.js';
import { WorldService } from '../../core/world/world-service.js';
import { SampleClaudeCodeSessions, SampleExportFiles } from './import-samples.js';
import { longHistory, shortHistory } from './seed-conversations.js';
import { applyPreviewSky, type PreviewSky } from './preview-sky.js';
import { buildCity } from './city-scenario.js';
import { buildTown } from './town-scenario.js';
import { buildStarter } from './starter-scenario.js';
import { PreviewUsage } from './preview-usage.js';
import { SimulatedAgentRuntime, browserTimer } from './simulated-runtime.js';

/** Notable starting states for the browser preview, chosen with `?scenario=<name>`. */
export const SCENARIOS = [
  'fresh',
  'dormant',
  'dormant-old',
  'working',
  'waiting-approval',
  'has-result',
  'claude-no-key',
  /** Awake, with a conversation long enough to scroll, including a multi-paragraph reply. */
  'long-history',
  /** Asleep, with the same long conversation, for the wake pop-up's recent messages. */
  'dormant-long',
  /** Not a village: a page laying out every UI component and state, for reviewing the look. */
  'ui-gallery',
  /** A built-up village: roads, a bridge, farms with crops, huts, a town hall and a site being built. */
  'town',
  /** The town grown into a city: a square, inn, shop, keep, quarry, a pen of animals, ducks and a rowboat. */
  'city',
  'starter',
  /** One villager mid-turn with two helper agents following it as ghosts. */
  'subagents',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export function parseScenario(search: string): Scenario {
  const value = new URLSearchParams(search).get('scenario');
  return (SCENARIOS as readonly string[]).includes(value ?? '') ? (value as Scenario) : 'fresh';
}

/** `?seed=<n>` picks the world; without it every load is a new world. */
export function parseSeed(search: string): number | undefined {
  const value = new URLSearchParams(search).get('seed');
  if (value === null || !/^\d{1,10}$/.test(value)) {
    return undefined;
  }
  return Number(value);
}

/**
 * `?customs=demo` registers a few custom pieces (a castle tower, a flag) as an agent might, with
 * no art yet, so the editor's "My things" and the placeholder tile can be tried in the preview.
 */
export function parseDemoKinds(search: string): boolean {
  return new URLSearchParams(search).get('customs') === 'demo';
}

const DEMO_KINDS: readonly CustomKindDefinition[] = [
  { id: 'custom:castle_tower', title: 'Castle tower', description: 'A round stone tower with arrow slits.', category: 'housing', footprint: { w: 2, h: 2 }, blocksMovement: true, build: { instant: false, cost: { stone: 8 }, workSeconds: 60 } },
  { id: 'custom:flag', title: 'Flag', description: 'A flag on a tall pole.', category: 'decoration', footprint: { w: 1, h: 1 }, blocksMovement: false, build: { instant: true } },
  { id: 'custom:banner_hall', title: 'Banner hall', description: 'A long hall hung with banners.', category: 'housing', footprint: { w: 4, h: 2 }, blocksMovement: true, build: { instant: true } },
];

/**
 * Pretends to store a key. The browser preview never keeps the text that was typed; it only
 * remembers that something was "saved", so the settings screen can be exercised.
 */
class PretendCredentials implements CredentialManager {
  private readonly stored = { anthropic: false, openai: false };

  get hasKey(): boolean {
    return this.stored.anthropic;
  }

  get hasOpenAiKey(): boolean {
    return this.stored.openai;
  }

  async status(): Promise<CredentialStatus> {
    return { ...this.stored, encryptionAvailable: true };
  }

  async save(provider: KeyProvider, key: string): Promise<CredentialStatus> {
    if (key) this.stored[provider] = true;
    return this.status();
  }

  async clear(provider: KeyProvider): Promise<CredentialStatus> {
    this.stored[provider] = false;
    return this.status();
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The whole core running inside the page: the real VillageController over an in-memory store
 * and the simulated agent runtime, a real simulated World ticking on browser timers, and a
 * Director with the scripted planner. Used automatically when there is no `window.village` (a
 * plain browser), so the entire village works without Electron or an API key. Nothing is saved:
 * a reload starts afresh (the same world again with the same `?seed=`).
 */
interface PreviewBattery extends EventTarget {
  readonly charging: boolean;
}

type PreviewNavigator = Navigator & {
  readonly deviceMemory?: number;
  getBattery?(): Promise<PreviewBattery>;
};

export class SimulatedBridge implements AppBridge {
  private readonly battery = (globalThis.navigator as PreviewNavigator | undefined)?.getBattery?.()
    .catch(() => undefined);
  private readonly previewUsage = new PreviewUsage();

  async getPerformanceMachine(): Promise<PerformanceMachine> {
    const battery = await this.battery;
    const browser = globalThis.navigator as PreviewNavigator | undefined;
    const processors = browser?.hardwareConcurrency;
    const memoryGb = browser?.deviceMemory;
    return {
      onBattery: battery?.charging === false,
      ...(processors === undefined ? {} : { processors }),
      ...(memoryGb === undefined ? {} : { memoryGb }),
    };
  }

  onPerformanceMachine(listener: (machine: PerformanceMachine) => void): () => void {
    let subscribed = true;
    const report = (): void => {
      void this.getPerformanceMachine().then((machine) => {
        if (subscribed) listener(machine);
      });
    };
    void this.battery?.then((battery) => {
      if (subscribed) battery?.addEventListener('chargingchange', report);
    });
    return () => {
      subscribed = false;
      void this.battery?.then((battery) => battery?.removeEventListener('chargingchange', report));
    };
  }

  async startUsage(): Promise<void> {
    this.previewUsage.start();
  }

  async stopUsage(): Promise<void> {
    this.previewUsage.stop();
  }

  onUsageSample(listener: (sample: HostUsageSample) => void): () => void {
    return this.previewUsage.subscribe(listener);
  }

  readonly seed: number;
  private readonly core: VillageCore;
  private readonly ready: Promise<void>;
  private nextId = 1;

  constructor(scenario: Scenario, seed: number | undefined, demoKinds = false, sky: PreviewSky = {}) {
    this.seed = seed ?? Math.floor(Math.random() * 1_000_000);
    const credentials = new PretendCredentials();
    const store = new InMemoryVillageStore();
    const reportError = (message: string, error: unknown): void => console.error(message, error);
    // The village library in memory: nothing is saved in the preview.
    const library = new VillageLibrary(new LibraryService({ store: new InMemoryDocumentStore(), clock: systemClock, newId: () => `sim-fact-${this.nextId++}`, reportError }));
    const controller = new VillageController({
      store,
      runtime: new SimulatedAgentRuntime(browserTimer, () => credentials.hasKey, library.access, () => credentials.hasOpenAiKey),
      credentials,
      workspaces: { provision: async (id) => `/simulated/villagers/${id}/workspace` },
      clock: systemClock,
      newId: () => `sim-${this.nextId++}`,
      reportError,
      library,
    });
    const world = new WorldService({
      store: new InMemoryDocumentStore(),
      scheduler: timerScheduler,
      now: () => Date.now(),
      newSeed: () => this.seed,
      reportError,
      ...(scenario === 'town' || scenario === 'city' || scenario === 'starter' || demoKinds || sky.weather || sky.time
        ? {
            prepare: (world: World) => {
              // The furnished previews use the original layout, with the same extra land as a saved town.
              const furnished = scenario === 'city' || scenario === 'town' || scenario === 'starter';
              const base = furnished ? World.generate({ seed: world.seed, width: 64, height: 40, villagerCount: world.villagers().length }) : world;
              const prepared = (scenario === 'city' ? buildCity(base) : scenario === 'town' ? buildTown(base)
                : scenario === 'starter' ? buildStarter(base) : base).growMap();
              if (demoKinds) for (const kind of DEMO_KINDS) prepared.registerCustomKind(kind);
              applyPreviewSky(prepared, sky);
              return prepared;
            },
          }
        : {}),
      log: (message) => console.info(message),
    });
    const director = new DirectorService({
      store: new InMemoryDocumentStore(),
      brains: new PreviewBrainFactory(),
      now: () => Date.now(),
      scheduler: timerScheduler,
      reportError,
    });
    const now = Date.now();
    this.core = new VillageCore({
      maps: new MapLibrary(world, new MemoryMapLibrary(), previewMapFiles, baseMaps),
      controller,
      world,
      director,
      // Made-up sessions and conversations, so the import view can be looked at; imports run on the simulated agent.
      imports: { claudeCode: new SampleClaudeCodeSessions(now), exports: new SampleExportFiles(now), provider: 'simulated' },
      library,
    });
    this.ready = this.seedScenario(store, scenario).then(() => this.core.start()).then(() => this.play(scenario));
  }

  async getSnapshot(): Promise<AppSnapshot> {
    await this.ready;
    return this.core.getSnapshot();
  }

  async sendPrompt(villagerId: VillagerId, text: string): Promise<void> {
    await this.ready;
    return this.core.sendPrompt(villagerId, text);
  }

  async resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): Promise<void> {
    await this.ready;
    return this.core.resolvePermission(villagerId, requestId, decision);
  }

  async interrupt(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.core.interrupt(villagerId);
  }

  async wake(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.core.wake(villagerId);
  }

  async markResultSeen(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.core.markResultSeen(villagerId);
  }

  async updateVillager(villagerId: VillagerId, patch: VillagerPatch): Promise<void> {
    await this.ready;
    return this.core.updateVillager(villagerId, patch);
  }

  async shareContext(fromId: VillagerId, toId: VillagerId): Promise<ShareContextReply> {
    await this.ready;
    return this.core.shareContext(fromId, toId);
  }

  async discardContext(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.core.discardContext(villagerId);
  }

  async setApiKey(provider: KeyProvider, key: string): Promise<CredentialStatus> {
    await this.ready;
    return this.core.setApiKey(provider, key);
  }

  async clearApiKey(provider: KeyProvider): Promise<CredentialStatus> {
    await this.ready;
    return this.core.clearApiKey(provider);
  }

  async listModels({ provider, baseUrl }: ModelListRequest): Promise<ModelList> {
    if (provider === 'local') {
      if (baseUrl === 'http://localhost:11434/v1') {
        return { models: [{ id: 'qwen3.5:4b', label: 'Qwen 3.5 4B' }], status: 'Sample models from Ollama.' };
      }
      return { models: [], status: 'No model list answered at that address.' };
    }
    const { credentials } = await this.getSnapshot();
    const stored = provider === 'claude' ? credentials.anthropic : credentials.openai;
    const models = provider === 'claude' ? CLAUDE_MODEL_CHOICES : OPENAI_MODEL_CHOICES;
    const sample = provider === 'claude' ? { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' } : { id: 'gpt-4.1', label: 'GPT-4.1' };
    return {
      models: stored ? [...models, sample] : models,
      status: stored ? 'Sample models for the browser preview.' : 'Built-in models. Add an API key to see more.',
    };
  }

  onAgentEvent(listener: AgentEventListener): () => void {
    return this.core.onAgentEvent(listener);
  }

  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void {
    return this.core.onSnapshot(listener);
  }

  async getWorld(): Promise<WorldView> {
    await this.ready;
    return this.core.getWorld();
  }

  onWorldUpdate(listener: (update: WorldUpdate) => void): () => void {
    return this.core.onWorldUpdate(listener);
  }

  async submitIntent(request: WorldIntentRequest): Promise<WorldIntentReply> {
    await this.ready;
    return this.core.submitIntent(request);
  }

  async pickUpVillager(villagerId: VillagerId): Promise<PickUpReply> {
    await this.ready;
    return this.core.pickUpVillager(villagerId);
  }

  async dropVillager(villagerId: VillagerId, tile: TilePoint | null): Promise<DropReply> {
    await this.ready;
    return this.core.dropVillager(villagerId, tile);
  }

  async pickUpAnimal(animalId: string): Promise<PickUpReply> {
    await this.ready;
    return this.core.pickUpAnimal(animalId);
  }

  async dropAnimal(animalId: string, tile: TilePoint | null): Promise<AnimalDropReply> {
    await this.ready;
    return this.core.dropAnimal(animalId, tile);
  }

  async availableActions(villagerId: VillagerId, actionIds: readonly string[]): Promise<readonly string[]> {
    await this.ready;
    return this.core.availableActions(villagerId, actionIds);
  }

  async cancelTask(villagerId: VillagerId): Promise<WorldIntentReply> {
    await this.ready;
    return this.core.cancelTask(villagerId);
  }

  async setViewVisible(visible: boolean): Promise<void> {
    await this.ready;
    return this.core.setViewVisible(visible);
  }

  async setTimeOfDay(choice: TimeOfDayChoice): Promise<EditReply> {
    await this.ready;
    return this.core.setTimeOfDay(choice);
  }

  async setWeather(choice: WeatherChoice): Promise<EditReply> {
    await this.ready;
    return this.core.setWeather(choice);
  }

  /** Reads the preview's map library. */
  async getMaps(): Promise<import('@agentverse/protocol').MapsReply> {
    await this.ready;
    return this.core.getMaps();
  }

  /** Uses the same map operations as the desktop. */
  async mapCommand(command: import('@agentverse/protocol').MapCommand): Promise<import('@agentverse/protocol').MapsReply> {
    await this.ready;
    const request = command.type === 'generate' && !command.seed?.trim()
      ? { ...command, seed: String(globalThis.crypto.getRandomValues(new Uint32Array(1))[0]) }
      : command;
    return this.core.mapCommand(request);
  }

  async setGameMode(mode: GameMode): Promise<EditReply> {
    await this.ready;
    return this.core.setGameMode(mode);
  }

  async getDirector(): Promise<DirectorView> {
    await this.ready;
    return this.core.getDirector();
  }

  async directorCommand(command: DirectorCommand): Promise<DirectorView> {
    await this.ready;
    return this.core.directorCommand(command);
  }

  onDirectorUpdate(listener: (view: DirectorView) => void): () => void {
    return this.core.onDirectorUpdate(listener);
  }

  async getLibrary(): Promise<LibraryView> {
    await this.ready;
    return this.core.getLibrary();
  }

  async libraryCommand(command: LibraryCommand): Promise<LibraryCommandReply> {
    await this.ready;
    return this.core.libraryCommand(command);
  }

  onLibraryUpdate(listener: (update: LibraryUpdate) => void): () => void {
    return this.core.onLibraryUpdate(listener);
  }

  async getPlaceables(): Promise<PlaceableCatalogue> {
    await this.ready;
    return this.core.getPlaceables();
  }

  onPlaceablesChanged(listener: (catalogue: PlaceableCatalogue) => void): () => void {
    return this.core.onPlaceablesChanged(listener);
  }

  async previewPlacement(request: EditorPlacement): Promise<PlacementPreviewReply> {
    await this.ready;
    return this.core.previewPlacement(request);
  }

  async placeThing(request: EditorPlacement): Promise<PlaceReply> {
    await this.ready;
    return this.core.placeThing(request);
  }

  async placeNatural(kind: string, at: TilePoint, variant?: number): Promise<PlaceReply> {
    await this.ready;
    return this.core.placeNatural(kind, at, variant);
  }

  async cancelPlacement(id: string): Promise<EditReply> {
    await this.ready;
    return this.core.cancelPlacement(id);
  }

  async previewMove(from: TilePoint, to: TilePoint): Promise<EditReply> {
    await this.ready;
    return this.core.previewMove(from, to);
  }

  async moveFeature(from: TilePoint, to: TilePoint): Promise<EditReply> {
    await this.ready;
    return this.core.moveFeature(from, to);
  }

  async removeFeature(at: TilePoint): Promise<EditReply> {
    await this.ready;
    return this.core.removeFeature(at);
  }

  async removeAnimal(animalId: string): Promise<EditReply> {
    await this.ready;
    return this.core.removeAnimal(animalId);
  }

  async finishNow(placementId?: string): Promise<EditReply> {
    await this.ready;
    return this.core.finishNow(placementId);
  }

  async undoEdit(): Promise<UndoReply> {
    await this.ready;
    return this.core.undoEdit();
  }

  async getUndoState(): Promise<UndoState> {
    await this.ready;
    return this.core.getUndoState();
  }

  async previewGround(ground: string, at: TilePoint): Promise<EditReply> {
    await this.ready;
    return this.core.previewGround(ground, at);
  }

  async paintGround(ground: string, tiles: readonly TilePoint[], continuing: boolean): Promise<EditReply> {
    await this.ready;
    return this.core.paintGround(ground, tiles, continuing);
  }

  async addVillager(): Promise<VillagerChangeReply> {
    await this.ready;
    return this.core.addVillager();
  }

  async removeVillager(villagerId: VillagerId): Promise<VillagerChangeReply> {
    await this.ready;
    return this.core.removeVillager(villagerId);
  }

  async listClaudeCodeSessions(): Promise<ClaudeCodeListing> {
    await this.ready;
    return this.core.listClaudeCodeSessions();
  }

  async clearClaudeExport(): Promise<void> {
    return this.core.clearClaudeExport();
  }

  async pickClaudeExport(): Promise<ExportListing> {
    await this.ready;
    return this.core.pickClaudeExport();
  }

  async importChat(request: ImportRequest): Promise<ImportReply> {
    await this.ready;
    return this.core.importChat(request);
  }

  /** Puts a saved villager in the store before the controller loads it. */
  private async seedScenario(store: InMemoryVillageStore, scenario: Scenario): Promise<void> {
    const seeded: readonly Scenario[] = ['dormant', 'dormant-old', 'dormant-long', 'claude-no-key', 'long-history', 'town'];
    if (!seeded.includes(scenario)) {
      return;
    }
    const now = Date.now();
    const lastActive = new Date(now - (scenario === 'dormant-old' ? 30 : scenario === 'long-history' ? 0 : 2) * DAY_MS).toISOString();
    const id = 'pip';
    // A saved session makes the villager load asleep; without one it loads awake.
    const asleep = scenario === 'dormant' || scenario === 'dormant-old' || scenario === 'dormant-long';
    const profile: VillagerProfile = {
      id,
      ...FIRST_VILLAGER,
      ...(scenario === 'claude-no-key' ? { providerId: 'claude' as const } : {}),
      ...(asleep ? { sessionId: 'simulated-saved-session' } : {}),
      workspaceDir: `/simulated/villagers/${id}/workspace`,
      createdAt: new Date(now - 60 * DAY_MS).toISOString(),
      lastActiveAt: lastActive,
    };
    await store.saveProfile(profile);
    const journal: JournalEntry[] =
      scenario === 'long-history' || scenario === 'dormant-long' ? longHistory(now) : scenario === 'claude-no-key' ? [] : shortHistory(lastActive);
    if (journal.length > 0) {
      await store.appendJournal(id, journal);
    }
    if (scenario === 'town') {
      const mossId = 'moss';
      await store.saveProfile({ ...profile, id: mossId, name: 'Moss', workspaceDir: '/simulated/villagers/moss/workspace' });
      await store.appendJournal(mossId, [
        { id: 'seed-town-1', at: lastActive, role: 'user', text: 'Can you review the release checklist?' },
        { id: 'seed-town-2', at: lastActive, role: 'assistant', text: 'The release checklist looks good. I added a reminder to test the bridge.' },
      ]);
    }
  }

  /** Drives the village into the requested state after start-up. */
  private async play(scenario: Scenario): Promise<void> {
    const first = (await this.core.getSnapshot()).villagers[0];
    if (!first) {
      return;
    }
    const prompts: Partial<Record<Scenario, string>> = {
      working: 'Summarise the project notes',
      'waiting-approval': 'Please run the tests',
      'has-result': 'Say hello',
      subagents: 'Delegate: survey the workspace and check the tests',
    };
    const prompt = prompts[scenario];
    if (prompt) {
      await this.core.sendPrompt(first.profile.id, prompt);
    }
  }
}
