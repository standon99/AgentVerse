import type { KeyProvider, ModelList, ModelListRequest } from './models.js';
import type { ImportBridge } from './chat-import.js';
import type { LibraryBridge } from './library.js';
import type { MapsBridge } from './maps.js';
import type { AgentEventListener, PermissionDecision, PermissionRequest, PermissionRequestId } from './agent-events.js';
import type { DirectorCommand, DirectorView } from './director.js';
import type { EditReply, EditorBridge } from './editor.js';
import type { ShareContextReply } from './shared-context.js';
import type { VillagerId, VillagerProfile } from './villager.js';
import type { AnimalDropReply, DropReply, GameMode, PickUpReply, TilePoint, TimeOfDayChoice, WeatherChoice, WorldIntentReply, WorldIntentRequest, WorldUpdate, WorldView } from './world.js';

/** Secure storage availability and which provider keys are stored. */
export interface CredentialStatus {
  readonly anthropic: boolean;
  readonly openai: boolean;
  /** False when the operating system offers no secure storage; the key is then refused, not stored in plain text. */
  readonly encryptionAvailable: boolean;
}

export interface JournalEntry {
  readonly id: string;
  /** ISO 8601. */
  readonly at: string;
  readonly role: 'user' | 'assistant' | 'status' | 'system';
  readonly text: string;
}

/**
 * What the villager is doing, as far as the view is concerned.
 * - dormant: saved conversation, no process, costs nothing until woken.
 * - idle: awake and waiting for a prompt.
 * - working: a turn is running.
 * - waiting-approval: a turn is paused on a permission request.
 * - has-result: a turn finished and the user has not looked at the result yet.
 */
export type VillagerActivity = 'dormant' | 'idle' | 'working' | 'waiting-approval' | 'has-result';

export interface VillagerView {
  readonly profile: VillagerProfile;
  readonly activity: VillagerActivity;
  readonly pendingPermission?: PermissionRequest;
  readonly journal: readonly JournalEntry[];
  /** Helper agents running in the current turn, oldest first. Absent when there are none; never saved. */
  readonly subagents?: readonly SubagentView[];
  /** Names of the villagers whose shared context this one holds for its next prompt, oldest first. Absent when there is none. */
  readonly contextFrom?: readonly string[];
}

/** A helper agent started by a villager's agent, as the view shows it (a ghost beside the villager). */
export interface SubagentView {
  /** The id of the tool call that started it. */
  readonly id: string;
  readonly title: string;
  readonly subagentType?: string;
  /** ISO 8601. */
  readonly startedAt: string;
  /** Its latest activity lines, newest last, at most `SUBAGENT_ACTIVITY_LINES`. */
  readonly activity: readonly string[];
}

/** How many activity lines a subagent keeps. */
export const SUBAGENT_ACTIVITY_LINES = 5;

/** The original single-key status shape accepted by snapshot readers. */
interface LegacyCredentialStatus {
  readonly hasApiKey: boolean;
  readonly anthropic?: never;
  readonly openai?: never;
  readonly encryptionAvailable: boolean;
}

export interface AppSnapshot {
  readonly villagers: readonly VillagerView[];
  readonly credentials: CredentialStatus | LegacyCredentialStatus;
}

export type VillagerPatch = Partial<Pick<VillagerProfile, 'name' | 'providerId' | 'model' | 'local' | 'trust' | 'look' | 'sharesLibrary'>> & {
  /** The user's own chat title. Empty text returns the villager to its automatic title. */
  readonly chatTitle?: string;
};

/**
 * The view's only door to the rest of the app. In Electron it is implemented over IPC and
 * exposed as `window.village`; in a plain browser a simulated implementation stands in, so
 * the view can be developed and tested without Electron.
 */
export interface VillageBridge {
  getSnapshot(): Promise<AppSnapshot>;
  sendPrompt(villagerId: VillagerId, text: string): Promise<void>;
  resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): Promise<void>;
  interrupt(villagerId: VillagerId): Promise<void>;
  /** Dormant to idle. Spends nothing until the next prompt. */
  wake(villagerId: VillagerId): Promise<void>;
  /** has-result to idle. */
  markResultSeen(villagerId: VillagerId): Promise<void>;
  updateVillager(villagerId: VillagerId, patch: VillagerPatch): Promise<void>;
  /**
   * The first villager tells the second what its conversation knows: a briefing note made from its
   * journal, kept until the second one's next prompt. Calls no model. Refused with a reason, among
   * others, while the listener is mid-turn.
   */
  shareContext(fromId: VillagerId, toId: VillagerId): Promise<ShareContextReply>;
  /** Throws away the shared context a villager is holding. */
  discardContext(villagerId: VillagerId): Promise<void>;
  /** The key goes straight to secure storage in the main process and is never returned. */
  setApiKey(provider: KeyProvider, key: string): Promise<CredentialStatus>;
  clearApiKey(provider: KeyProvider): Promise<CredentialStatus>;
  /** Raw agent events, for streaming text into bubbles. Returns an unsubscribe function. */
  onAgentEvent(listener: AgentEventListener): () => void;
  /** Pushed whenever app state changes. Returns an unsubscribe function. */
  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void;
}

/** The world simulation, as the view reads and steers it. */
export interface WorldBridge {
  getWorld(): Promise<WorldView>;
  /** Batches of changes, one per simulation tick that changed something. Returns an unsubscribe function. */
  onWorldUpdate(listener: (update: WorldUpdate) => void): () => void;
  /** Asks a villager to do something in the world, with the user's authority. */
  submitIntent(request: WorldIntentRequest): Promise<WorldIntentReply>;
  /** The user picks a villager up: it stops what it was doing in the world and nobody can assign it until dropped. */
  pickUpVillager(villagerId: VillagerId): Promise<PickUpReply>;
  /** Puts a carried villager down on a tile, or back where it was picked up when `tile` is null. */
  dropVillager(villagerId: VillagerId, tile: TilePoint | null): Promise<DropReply>;
  /** The user picks an animal up: it stops where it is until put down. */
  pickUpAnimal(animalId: string): Promise<PickUpReply>;
  /** Puts a carried animal down on a tile, or back where it was picked up when `tile` is null. The animal is always let go. */
  dropAnimal(animalId: string, tile: TilePoint | null): Promise<AnimalDropReply>;
  /**
   * Which of these actions the simulation would accept for this villager right now, by asking the
   * simulation itself (a dry run of its own validation), so a menu offers only what can happen.
   */
  availableActions(villagerId: VillagerId, actionIds: readonly string[]): Promise<readonly string[]>;
  /** Stops the villager's current task in the world (not its agent turn). */
  cancelTask(villagerId: VillagerId): Promise<WorldIntentReply>;
  /**
   * Whether the village can be seen. While it cannot, the core slows the simulation's tick and
   * the director makes no calls.
   */
  setViewVisible(visible: boolean): Promise<void>;
  /** Holds the weather on one kind at once, or (`automatic`) lets it change by itself again from where it is. The hold is saved with the world. */
  setTimeOfDay(choice: TimeOfDayChoice): Promise<EditReply>;
  setWeather(choice: WeatherChoice): Promise<EditReply>;
  /** Switches between survival and creative at once; saved with the world. */
  setGameMode(mode: GameMode): Promise<EditReply>;
}

/** The orchestrator panel's door to the director in the core. */
export interface DirectorBridge {
  getDirector(): Promise<DirectorView>;
  /** Returns the director's state after the command. */
  directorCommand(command: DirectorCommand): Promise<DirectorView>;
  onDirectorUpdate(listener: (view: DirectorView) => void): () => void;
}

/** Hardware and power inputs used by the view to pick its render budget. */
export interface PerformanceMachine {
  readonly onBattery?: boolean;
  readonly processors?: number;
  readonly memoryGb?: number;
}

export interface PerformanceBridge {
  getPerformanceMachine(): Promise<PerformanceMachine>;
  onPerformanceMachine(listener: (machine: PerformanceMachine) => void): () => void;
}

/**
 * One reading of this app's own resource use. Null means the host cannot say.
 * `gpuKnown` is false until the host has decided, so the view can show that it is still measuring.
 */
export interface HostUsageSample {
  readonly cpuPercent: number | null;
  readonly memoryMb: number | null;
  /** Claude Code programs for which the host has no memory reading. */
  readonly unmeasuredClaude?: number;
  readonly gpuPercent: number | null;
  readonly gpuKnown: boolean;
}

/**
 * Resource samples for the performance menu. Nothing is read until `startUsage`, and `stopUsage`
 * ends the timer and any helper process.
 */
export interface UsageBridge {
  startUsage(): Promise<void>;
  stopUsage(): Promise<void>;
  onUsageSample(listener: (sample: HostUsageSample) => void): () => void;
}

/** What became of adding or removing a villager in the town register. */
export type VillagerChangeReply =
  | { readonly ok: true; readonly villagerId: VillagerId; readonly summary: string }
  | { readonly ok: false; readonly reason: string };

/** The town register's door: who lives in the village. The world decides; the villagers' profiles follow. */
export interface RegisterBridge {
  /** Someone new moves in with the next unused name, on the simulated agent. Refused when the village is full. */
  addVillager(): Promise<VillagerChangeReply>;
  /**
   * The villager leaves the village and its profile and journal are archived, not deleted.
   * Refused while its agent is mid-turn, and for the last villager.
   */
  removeVillager(villagerId: VillagerId): Promise<VillagerChangeReply>;
}

/** Everything the village view talks to: villagers and their agents, the world, the director and the map editor. */
export interface AppBridge extends VillageBridge, WorldBridge, DirectorBridge, EditorBridge, PerformanceBridge, UsageBridge, RegisterBridge, ImportBridge, LibraryBridge, MapsBridge {
  /** Lists models through the host process. */
  listModels(request: ModelListRequest): Promise<ModelList>;
}

/** IPC channel names shared by the main process and the preload script. */
export const IPC = {
  getPerformanceMachine: 'village:get-performance-machine',
  performanceMachine: 'village:performance-machine',
  startUsage: 'village:start-usage',
  stopUsage: 'village:stop-usage',
  usageSample: 'village:usage-sample',
  getSnapshot: 'village:get-snapshot',
  sendPrompt: 'village:send-prompt',
  resolvePermission: 'village:resolve-permission',
  interrupt: 'village:interrupt',
  wake: 'village:wake',
  markResultSeen: 'village:mark-result-seen',
  updateVillager: 'village:update-villager',
  shareContext: 'village:share-context',
  discardContext: 'village:discard-context',
  setApiKey: 'village:set-api-key',
  clearApiKey: 'village:clear-api-key',
  listModels: 'village:list-models',
  getWorld: 'village:get-world',
  submitIntent: 'village:submit-intent',
  cancelTask: 'village:cancel-task',
  pickUpVillager: 'village:pick-up-villager',
  dropVillager: 'village:drop-villager',
  pickUpAnimal: 'village:pick-up-animal',
  dropAnimal: 'village:drop-animal',
  availableActions: 'village:available-actions',
  setViewVisible: 'village:set-view-visible',
  setTimeOfDay: 'village:set-time-of-day',
  setWeather: 'village:set-weather',
  setGameMode: 'village:set-game-mode',
  getDirector: 'village:get-director',
  directorCommand: 'village:director-command',
  getPlaceables: 'village:get-placeables',
  previewPlacement: 'village:preview-placement',
  placeThing: 'village:place-thing',
  placeNatural: 'village:place-natural',
  cancelPlacement: 'village:cancel-placement',
  previewMove: 'village:preview-move',
  moveFeature: 'village:move-feature',
  removeFeature: 'village:remove-feature',
  removeAnimal: 'village:remove-animal',
  finishNow: 'village:finish-now',
  undoEdit: 'village:undo-edit',
  getUndoState: 'village:get-undo-state',
  previewGround: 'village:preview-ground',
  paintGround: 'village:paint-ground',
  addVillager: 'village:add-villager',
  removeVillager: 'village:remove-villager',
  listClaudeCodeSessions: 'village:list-claude-code-sessions',
  clearClaudeExport: 'village:clear-claude-export',
  pickClaudeExport: 'village:pick-claude-export',
  importChat: 'village:import-chat',
  agentEvent: 'village:agent-event',
  snapshot: 'village:snapshot',
  worldUpdate: 'village:world-update',
  getMaps: 'village:get-maps',
  mapCommand: 'village:map-command',
  directorUpdate: 'village:director-update',
  placeablesChanged: 'village:placeables-changed',
  // The village library.
  getLibrary: 'village:get-library',
  libraryCommand: 'village:library-command',
  libraryUpdate: 'village:library-update',
} as const;

/** Channels the main process pushes on; every other channel is an invoke from the view. */
export const PUSH_CHANNELS = [IPC.performanceMachine, IPC.usageSample, IPC.agentEvent, IPC.snapshot, IPC.worldUpdate, IPC.directorUpdate, IPC.placeablesChanged, IPC.libraryUpdate] as const;
