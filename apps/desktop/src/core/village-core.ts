import type { KeyProvider } from '@agentverse/protocol';
import type {
  MapCommand,
  MapsReply,
  AgentEventListener,
  AnimalDropReply,
  AppBridge,
  PerformanceBridge,
  UsageBridge,
  AppSnapshot,
  ClaudeCodeListing,
  CredentialStatus,
  DirectorCommand,
  ExportListing,
  ImportReply,
  ImportRequest,
  ProviderId,
  DropReply,
  EditReply,
  EditorPlacement,
  GameMode,
  LibraryCommand,
  LibraryCommandReply,
  LibraryUpdate,
  LibraryView,
  PickUpReply,
  PlaceableCatalogue,
  PlaceReply,
  PlacementPreviewReply,
  TilePoint,
  UndoReply,
  UndoState,
  DirectorView,
  PermissionDecision,
  PermissionRequestId,
  ShareContextReply,
  VillagerChangeReply,
  VillagerId,
  VillagerPatch,
  TimeOfDayChoice,
  WeatherChoice,
  WorldIntentReply,
  WorldIntentRequest,
  WorldUpdate,
  WorldView,
} from '@agentverse/protocol';
import { ChatImportService, type ClaudeCodeSessions, type ExportFiles } from './chat-import/chat-import-service.js';
import type { DirectorService } from './director/director-service.js';
import { LibraryService } from './library/library-service.js';
import { hasLibrary, VillageLibrary } from './library/village-library.js';
import { InMemoryDocumentStore, systemClock } from './ports.js';
import type { VillageController } from './village-controller.js';
import { AgentWorldLink } from './world/agent-world-link.js';
import { EditorService } from './world/editor-service.js';
import { MapLibrary, MemoryMapLibrary } from './world/map-library.js';
import type { WorldService } from './world/world-service.js';

export interface VillageCoreDeps {
  readonly controller: VillageController;
  readonly world: WorldService;
  /** The desktop supplies disk storage and native file dialogs. */
  readonly maps?: MapLibrary;
  readonly director: DirectorService;
  /** Where conversations can be imported from. Without it the import view says there is nothing to import here. */
  readonly imports?: {
    readonly claudeCode?: ClaudeCodeSessions;
    readonly exports?: ExportFiles;
    /** The agent imported villagers run on. Defaults to Claude. */
    readonly provider?: ProviderId;
  };
  /** The village library. The same one must be given to the controller, so villagers can read it. Defaults to an unsaved one. */
  readonly library?: VillageLibrary;
}

/**
 * The core as one object: villagers and their agents, the world, and the director, wired
 * together and exposed as the single bridge the view talks to. The IPC router is a thin adapter
 * over it, and the browser preview runs this same class in the page.
 *
 * Start order matters: the world first (it decides who lives in the village), then the villagers'
 * profiles (one per inhabitant), then the link from conversation state to the world, then the
 * director, which plans over the finished world.
 */
export class VillageCore implements Omit<AppBridge, keyof PerformanceBridge | keyof UsageBridge | 'listModels'> {
  private viewVisible = true;
  private hostVisible = true;
  private unsubscribeLink: (() => void) | undefined;
  private link: AgentWorldLink | undefined;
  private readonly editor: EditorService;
  private readonly maps: MapLibrary;
  private readonly imports: ChatImportService;
  private readonly library: VillageLibrary;
  private readonly unsubscribeLibrary: (() => void)[] = [];

  constructor(private readonly deps: VillageCoreDeps) {
    this.editor = new EditorService(deps.world);
    this.maps = deps.maps ?? new MapLibrary(deps.world, new MemoryMapLibrary());
    this.library = deps.library ?? new VillageLibrary(new LibraryService({
      store: new InMemoryDocumentStore(),
      clock: systemClock,
      newId: () => globalThis.crypto.randomUUID(),
      reportError: () => undefined,
    }));
    this.imports = new ChatImportService({
      controller: deps.controller,
      addVillager: () => this.addVillager(),
      claudeCode: deps.imports?.claudeCode,
      exports: deps.imports?.exports,
      provider: deps.imports?.provider ?? 'claude',
    });
  }

  async start(): Promise<void> {
    const { world, controller, director } = this.deps;
    await world.start();
    await controller.start({ inhabitants: () => world.inhabitants(), adopt: (profile) => world.adopt(profile) });
    // Names changed in settings before the world could be renamed are brought across once.
    for (const view of (await controller.getSnapshot()).villagers) {
      world.rename(view.profile.id, view.profile.name);
    }
    const link = new AgentWorldLink(world);
    this.link = link;
    this.unsubscribeLink = controller.onSnapshot((snapshot) => link.update(snapshot));
    link.update(await controller.getSnapshot());
    await this.startLibrary();
    await director.start(world.world);
  }

  /** Loads the library, opens it while a library building stands, and keeps its list of sharers current. */
  private async startLibrary(): Promise<void> {
    const { world, controller } = this.deps;
    const library = this.library;
    library.attach({ profile: (id) => controller.profile(id), profiles: () => controller.profiles() });
    await library.service.load();
    library.setStanding(hasLibrary(world.world.features()));
    this.unsubscribeLibrary.push(
      world.onSimEvent((event) => { if (event.type === 'mapChanged') this.link?.mapChanged(); }),
      world.onUpdate((update) => {
        if (update.replacement || update.changes.some((change) => change.type === 'feature' || change.type === 'feature-moved')) {
          library.setStanding(hasLibrary(world.world.features()));
        }
      }),
      controller.onSnapshot(() => library.villagersChanged()),
    );
    library.villagersChanged();
  }

  /** Stops everything and writes the last state. The agent runtime is disposed by its owner. */
  async stop(): Promise<void> {
    this.unsubscribeLink?.();
    for (const unsubscribe of this.unsubscribeLibrary.splice(0)) unsubscribe();
    await this.deps.director.stop();
    await this.deps.controller.stop();
    await this.deps.world.stop();
    await this.library.service.stop();
  }

  /** Whether the host shows the window at all (minimised, hidden or closed windows do not). */
  setHostVisible(visible: boolean): void {
    this.hostVisible = visible;
    this.applyVisibility();
  }

  // ---- Villagers and agents --------------------------------------------------------------

  getSnapshot(): Promise<AppSnapshot> {
    return this.deps.controller.getSnapshot();
  }

  sendPrompt(villagerId: VillagerId, text: string): Promise<void> {
    return this.deps.controller.sendPrompt(villagerId, text);
  }

  resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): Promise<void> {
    return this.deps.controller.resolvePermission(villagerId, requestId, decision);
  }

  interrupt(villagerId: VillagerId): Promise<void> {
    return this.deps.controller.interrupt(villagerId);
  }

  wake(villagerId: VillagerId): Promise<void> {
    return this.deps.controller.wake(villagerId);
  }

  markResultSeen(villagerId: VillagerId): Promise<void> {
    return this.deps.controller.markResultSeen(villagerId);
  }

  async updateVillager(villagerId: VillagerId, patch: VillagerPatch): Promise<void> {
    await this.deps.controller.updateVillager(villagerId, patch);
    if (patch.name !== undefined) {
      // The controller cleans the name; the world takes whatever it settled on.
      const view = (await this.deps.controller.getSnapshot()).villagers.find((v) => v.profile.id === villagerId);
      if (view) this.deps.world.rename(villagerId, view.profile.name);
    }
  }

  shareContext(fromId: VillagerId, toId: VillagerId): Promise<ShareContextReply> {
    return this.deps.controller.shareContext(fromId, toId);
  }

  discardContext(villagerId: VillagerId): Promise<void> {
    return this.deps.controller.discardContext(villagerId);
  }

  setApiKey(provider: KeyProvider, key: string): Promise<CredentialStatus> {
    return this.deps.controller.setApiKey(provider, key);
  }

  clearApiKey(provider: KeyProvider): Promise<CredentialStatus> {
    return this.deps.controller.clearApiKey(provider);
  }

  onAgentEvent(listener: AgentEventListener): () => void {
    return this.deps.controller.onAgentEvent(listener);
  }

  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void {
    return this.deps.controller.onSnapshot(listener);
  }

  // ---- Town register -----------------------------------------------------------------------

  /** The world takes the newcomer in first (it owns who lives there); then the villager gets a profile. */
  async addVillager(): Promise<VillagerChangeReply> {
    const { controller, world } = this.deps;
    const added = world.addInhabitant(controller.newVillagerId());
    if (!added.ok) return added;
    await controller.welcome(added.inhabitant);
    return { ok: true, villagerId: added.inhabitant.id, summary: `${added.inhabitant.name} moved into the village.` };
  }

  /** Refused mid-turn and for the last villager; otherwise it leaves the world, then its profile and journal are archived. */
  async removeVillager(villagerId: VillagerId): Promise<VillagerChangeReply> {
    const { controller, world } = this.deps;
    const refusal = controller.removalRefusal(villagerId);
    if (refusal !== undefined) return { ok: false, reason: refusal };
    world.removeInhabitant(villagerId);
    const profile = await controller.archive(villagerId);
    return { ok: true, villagerId, summary: `${profile.name} left the village. The conversation is archived.` };
  }

  // ---- Importing chats from elsewhere ------------------------------------------------------

  listClaudeCodeSessions(): Promise<ClaudeCodeListing> {
    return this.imports.listClaudeCodeSessions();
  }

  async clearClaudeExport(): Promise<void> {
    return this.imports.clearClaudeExport();
  }

  pickClaudeExport(): Promise<ExportListing> {
    return this.imports.pickClaudeExport();
  }

  /** Moves a listed conversation in as a new villager, through the same path as "New villager". */
  importChat(request: ImportRequest): Promise<ImportReply> {
    return this.imports.importChat(request);
  }

  // ---- World -------------------------------------------------------------------------------

  async getWorld(): Promise<WorldView> {
    return this.deps.world.view();
  }

  onWorldUpdate(listener: (update: WorldUpdate) => void): () => void {
    return this.deps.world.onUpdate(listener);
  }

  async submitIntent(request: WorldIntentRequest): Promise<WorldIntentReply> {
    return this.deps.world.submit(request);
  }

  async pickUpVillager(villagerId: VillagerId): Promise<PickUpReply> {
    return this.deps.world.pickUp(villagerId);
  }

  async dropVillager(villagerId: VillagerId, tile: TilePoint | null): Promise<DropReply> {
    const reply = this.deps.world.drop(villagerId, tile);
    this.link?.placed(villagerId, reply.at);
    return reply;
  }

  async pickUpAnimal(animalId: string): Promise<PickUpReply> {
    return this.deps.world.pickUpAnimal(animalId);
  }

  async dropAnimal(animalId: string, tile: TilePoint | null): Promise<AnimalDropReply> {
    return this.deps.world.dropAnimal(animalId, tile);
  }

  async availableActions(villagerId: VillagerId, actionIds: readonly string[]): Promise<readonly string[]> {
    return this.deps.world.availableActions(villagerId, actionIds);
  }

  async cancelTask(villagerId: VillagerId): Promise<WorldIntentReply> {
    return this.deps.world.cancelTask(villagerId);
  }

  async setViewVisible(visible: boolean): Promise<void> {
    this.viewVisible = visible;
    this.applyVisibility();
  }

  async setTimeOfDay(choice: TimeOfDayChoice): Promise<EditReply> {
    return this.deps.world.setTimeOfDay(choice);
  }

  async setWeather(choice: WeatherChoice): Promise<EditReply> {
    return this.deps.world.setWeather(choice);
  }

  /** Reads the map library and the current map's details. */
  getMaps(): Promise<MapsReply> {
    return this.maps.request();
  }

  /** Applies a request from the map settings. */
  mapCommand(command: MapCommand): Promise<MapsReply> {
    return this.maps.request(command);
  }

  async setGameMode(mode: GameMode): Promise<EditReply> {
    return this.deps.world.setGameMode(mode);
  }

  // ---- Map editor --------------------------------------------------------------------------

  async getPlaceables(): Promise<PlaceableCatalogue> {
    return this.editor.catalogue();
  }

  onPlaceablesChanged(listener: (catalogue: PlaceableCatalogue) => void): () => void {
    return this.editor.onPlaceablesChanged(listener);
  }

  async previewPlacement(request: EditorPlacement): Promise<PlacementPreviewReply> {
    return this.editor.preview(request);
  }

  async placeThing(request: EditorPlacement): Promise<PlaceReply> {
    return this.editor.place(request);
  }

  async placeNatural(kind: string, at: TilePoint, variant?: number): Promise<PlaceReply> {
    return this.editor.placeNatural(kind, at, variant);
  }

  async cancelPlacement(id: string): Promise<EditReply> {
    return this.editor.cancelPlacement(id);
  }

  async previewMove(from: TilePoint, to: TilePoint): Promise<EditReply> {
    return this.editor.previewMove(from, to);
  }

  async moveFeature(from: TilePoint, to: TilePoint): Promise<EditReply> {
    return this.editor.moveFeature(from, to);
  }

  async removeFeature(at: TilePoint): Promise<EditReply> {
    return this.editor.removeFeature(at);
  }

  async removeAnimal(animalId: string): Promise<EditReply> {
    return this.editor.removeAnimal(animalId);
  }

  async finishNow(placementId?: string): Promise<EditReply> {
    return this.editor.finishNow(placementId);
  }

  async undoEdit(): Promise<UndoReply> {
    return this.editor.undo();
  }

  async getUndoState(): Promise<UndoState> {
    return this.editor.undoState();
  }

  async previewGround(ground: string, at: TilePoint): Promise<EditReply> {
    return this.editor.previewGround(ground, at);
  }

  async paintGround(ground: string, tiles: readonly TilePoint[], continuing: boolean): Promise<EditReply> {
    return this.editor.paintGround(ground, tiles, continuing);
  }

  // ---- Director ----------------------------------------------------------------------------

  async getDirector(): Promise<DirectorView> {
    return this.deps.director.view();
  }

  async directorCommand(command: DirectorCommand): Promise<DirectorView> {
    return this.deps.director.command(command);
  }

  onDirectorUpdate(listener: (view: DirectorView) => void): () => void {
    return this.deps.director.onUpdate(listener);
  }

  // ---- Library -----------------------------------------------------------------------------

  async getLibrary(): Promise<LibraryView> {
    return this.library.view();
  }

  async libraryCommand(command: LibraryCommand): Promise<LibraryCommandReply> {
    return this.library.command(command);
  }

  onLibraryUpdate(listener: (update: LibraryUpdate) => void): () => void {
    return this.library.onUpdate(listener);
  }

  private applyVisibility(): void {
    const visible = this.viewVisible && this.hostVisible;
    this.deps.world.setVisible(visible);
    this.deps.director.setVisible(visible);
  }
}
