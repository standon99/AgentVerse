import type { IpcMainInvokeEvent } from 'electron';
import {
  IPC,
  PUSH_CHANNELS,
  SESSION_ID_PATTERN,
  type AgentEvent,
  type CredentialStatus,
  type KeyProvider,
  type ModelList,
  type ModelListRequest,
  type AppBridge,
  type AppSnapshot,
  type DirectorCommand,
  type DirectorView,
  type EditorPlacement,
  type GameMode,
  type ImportRequest,
  type LibraryUpdate,
  type PlaceableCatalogue,
  type HostUsageSample,
  type PerformanceBridge,
  type PerformanceMachine,
  type PermissionDecision,
  type ProviderId,
  type TilePoint,
  type TrustLevel,
  type UsageBridge,
  type VillagerPatch,
  type TimeOfDayChoice,
  type WeatherChoice,
  type WorldIntentRequest,
  type WorldTarget,
  type WorldUpdate,
} from '@agentverse/protocol';
import type { UsageSampler } from './usage/usage-sampler.js';
import { toLibraryCommand } from './library-ipc.js';
import { toMapCommand } from './map-ipc.js';

/** The slice of Electron's `ipcMain` the router uses. */
export interface IpcRegistrar {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

/** Anything the main process pushes to the view. */
export type PushPayload = AgentEvent | AppSnapshot | WorldUpdate | DirectorView | PlaceableCatalogue | PerformanceMachine | HostUsageSample | LibraryUpdate;

/** Where pushed messages go: the village window, if it is open. */
export interface RendererSink {
  send(channel: string, payload: PushPayload): void;
  /** True when the invoke came from our own window's top frame. */
  isTrusted(event: IpcMainInvokeEvent): boolean;
}

type InvokeChannel = Exclude<(typeof IPC)[keyof typeof IPC], (typeof PUSH_CHANNELS)[number]>;

/**
 * Maps every invoke channel onto the village service and pushes events and snapshots to the
 * window. Arguments from the renderer are treated as untrusted and validated here.
 */
export class IpcRouter {
  private readonly unsubscribers: (() => void)[] = [];
  private readonly channels: InvokeChannel[] = [];

  constructor(
    private readonly ipc: IpcRegistrar,
    private readonly service: Omit<AppBridge, keyof PerformanceBridge | keyof UsageBridge | 'listModels'>,
    private readonly sink: RendererSink,
    private readonly performance: PerformanceBridge,
    private readonly usage: UsageSampler,
    private readonly listModels?: (request: ModelListRequest) => Promise<ModelList>,
  ) {}

  register(): void {
    this.handle(IPC.getPerformanceMachine, (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      return this.performance.getPerformanceMachine();
    });
    this.handle(IPC.startUsage, async (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      this.usage.start((sample) => this.sink.send(IPC.usageSample, sample));
    });
    this.handle(IPC.stopUsage, async (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      this.usage.stop();
    });
    this.handle(IPC.getSnapshot, () => this.service.getSnapshot());
    this.handle(IPC.sendPrompt, (id, text) => this.service.sendPrompt(str(id), str(text)));
    this.handle(IPC.resolvePermission, (id, requestId, decision) =>
      this.service.resolvePermission(str(id), str(requestId), toDecision(decision)),
    );
    this.handle(IPC.interrupt, (id) => this.service.interrupt(str(id)));
    this.handle(IPC.wake, (id) => this.service.wake(str(id)));
    this.handle(IPC.markResultSeen, (id) => this.service.markResultSeen(str(id)));
    this.handle(IPC.updateVillager, (id, patch) => this.service.updateVillager(str(id), toPatch(patch)));
    this.handle(IPC.shareContext, (fromId, toId) => this.service.shareContext(id(fromId), id(toId)));
    this.handle(IPC.discardContext, (villagerId) => this.service.discardContext(id(villagerId)));
    this.handle(IPC.setApiKey, async (provider, key) =>
      credentialFlags(await this.service.setApiKey(toKeyProvider(provider), str(key))));
    this.handle(IPC.clearApiKey, async (provider) =>
      credentialFlags(await this.service.clearApiKey(toKeyProvider(provider))));
    this.handle(IPC.listModels, async (value) => {
      const request = record(value, 'model list request');
      const provider = request['provider'];
      if (provider !== 'claude' && provider !== 'openai' && provider !== 'local') throw new Error('Choose a model provider.');
      const baseUrl = provider === 'local' ? str(request['baseUrl'] ?? '').slice(0, 2048) : '';
      return this.listModels?.({ provider, baseUrl, refresh: request['refresh'] === true })
        ?? { models: [], status: 'The model list is unavailable.' };
    });
    this.handle(IPC.getWorld, () => this.service.getWorld());
    this.handle(IPC.submitIntent, (request) => this.service.submitIntent(toIntentRequest(request)));
    this.handle(IPC.cancelTask, (id) => this.service.cancelTask(str(id)));
    this.handle(IPC.pickUpVillager, (villagerId) => this.service.pickUpVillager(id(villagerId)));
    this.handle(IPC.dropVillager, (villagerId, at) => this.service.dropVillager(id(villagerId), toTileOrNull(at)));
    this.handle(IPC.pickUpAnimal, (animalId) => this.service.pickUpAnimal(id(animalId)));
    this.handle(IPC.dropAnimal, (animalId, at) => this.service.dropAnimal(id(animalId), toTileOrNull(at)));
    this.handle(IPC.availableActions, (villagerId, actionIds) => this.service.availableActions(id(villagerId), ids(actionIds)));
    this.handle(IPC.setViewVisible, (visible) => this.service.setViewVisible(bool(visible)));
    this.handle(IPC.setTimeOfDay, (choice) => this.service.setTimeOfDay(toTimeOfDayChoice(choice)));
    this.handle(IPC.setWeather, (choice) => this.service.setWeather(toWeatherChoice(choice)));
    this.handle(IPC.setGameMode, (mode) => this.service.setGameMode(toGameMode(mode)));
    this.handle(IPC.getMaps, async (...args) => args.length === 0
      ? this.service.getMaps() : { ok: false, reason: 'The map list request is invalid.' });
    this.handle(IPC.mapCommand, async (...args) => {
      if (args.length !== 1) return { ok: false, reason: 'The map request is invalid.' };
      try {
        return this.service.mapCommand(toMapCommand(args[0]));
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : 'The map request is invalid.' };
      }
    });
    this.handle(IPC.getDirector, () => this.service.getDirector());
    this.handle(IPC.directorCommand, (command) => this.service.directorCommand(toDirectorCommand(command)));

    this.handle(IPC.getPlaceables, () => this.service.getPlaceables());
    this.handle(IPC.previewPlacement, (request) => this.service.previewPlacement(toPlacement(request)));
    this.handle(IPC.placeThing, (request) => this.service.placeThing(toPlacement(request)));
    this.handle(IPC.placeNatural, (kind, at, variant) => this.service.placeNatural(id(kind), toTilePoint(at), variant as number | undefined));
    this.handle(IPC.cancelPlacement, (target) => this.service.cancelPlacement(id(target)));
    this.handle(IPC.previewMove, (from, to) => this.service.previewMove(toTilePoint(from), toTilePoint(to)));
    this.handle(IPC.moveFeature, (from, to) => this.service.moveFeature(toTilePoint(from), toTilePoint(to)));
    this.handle(IPC.removeFeature, (at) => this.service.removeFeature(toTilePoint(at)));
    this.handle(IPC.removeAnimal, (animalId) => this.service.removeAnimal(id(animalId)));
    this.handle(IPC.finishNow, (placementId) => this.service.finishNow(placementId === undefined ? undefined : id(placementId)));
    this.handle(IPC.undoEdit, () => this.service.undoEdit());
    this.handle(IPC.getUndoState, () => this.service.getUndoState());
    this.handle(IPC.previewGround, (ground, at) => this.service.previewGround(id(ground), toTilePoint(at)));
    this.handle(IPC.paintGround, (ground, tiles, continuing) => this.service.paintGround(id(ground), toTileList(tiles), bool(continuing)));

    this.handle(IPC.addVillager, (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      return this.service.addVillager();
    });
    this.handle(IPC.removeVillager, (villagerId) => this.service.removeVillager(id(villagerId)));
    this.handle(IPC.listClaudeCodeSessions, (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      return this.service.listClaudeCodeSessions();
    });
    this.handle(IPC.clearClaudeExport, (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      return this.service.clearClaudeExport();
    });
    this.handle(IPC.pickClaudeExport, (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      return this.service.pickClaudeExport();
    });
    this.handle(IPC.importChat, (...args) => {
      if (args.length !== 1) throw new Error('Expected one import request');
      return this.service.importChat(toImportRequest(args[0]));
    });
    this.handle(IPC.getLibrary, (...args) => {
      if (args.length !== 0) throw new Error('Expected no arguments');
      return this.service.getLibrary();
    });
    this.handle(IPC.libraryCommand, (...args) => {
      if (args.length !== 1) throw new Error('Expected one library command');
      return this.service.libraryCommand(toLibraryCommand(args[0]));
    });

    this.unsubscribers.push(
      this.performance.onPerformanceMachine((machine) => this.sink.send(IPC.performanceMachine, machine)),
      this.service.onAgentEvent((event) => this.sink.send(IPC.agentEvent, event)),
      this.service.onSnapshot((snapshot) => this.sink.send(IPC.snapshot, snapshot)),
      this.service.onWorldUpdate((update) => this.sink.send(IPC.worldUpdate, update)),
      this.service.onDirectorUpdate((view) => this.sink.send(IPC.directorUpdate, view)),
      this.service.onPlaceablesChanged((catalogue) => this.sink.send(IPC.placeablesChanged, catalogue)),
      this.service.onLibraryUpdate((update) => this.sink.send(IPC.libraryUpdate, update)),
    );
  }

  dispose(): void {
    this.usage.stop();
    for (const channel of this.channels) {
      this.ipc.removeHandler(channel);
    }
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
  }

  private handle(channel: InvokeChannel, handler: (...args: unknown[]) => Promise<unknown>): void {
    this.channels.push(channel);
    this.ipc.handle(channel, (event, ...args) => {
      if (!this.sink.isTrusted(event)) {
        throw new Error('Rejected IPC from an untrusted frame');
      }
      return handler(...args);
    });
  }
}

const PROVIDERS: readonly ProviderId[] = ['simulated', 'claude', 'local', 'openai'];
const TRUST_LEVELS: readonly TrustLevel[] = ['ask-always', 'ask-risky', 'free-rein'];
const MAX_TEXT = 100_000;

function credentialFlags({ anthropic, openai, encryptionAvailable }: CredentialStatus): CredentialStatus {
  return { anthropic, openai, encryptionAvailable };
}

function toKeyProvider(value: unknown): KeyProvider {
  if (value === 'anthropic' || value === 'openai') return value;
  throw new Error('Choose Anthropic or OpenAI.');
}

function str(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_TEXT) {
    throw new TypeError('Expected a string argument');
  }
  return value;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError('Expected a boolean argument');
  }
  return value;
}

const MAX_ID = 200;

function id(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID) {
    throw new TypeError('Expected an id');
  }
  return value;
}

/** A short list of ids (action ids asked about together). */
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 32) {
    throw new TypeError('Expected a list of ids');
  }
  return value.map(id);
}

function tile(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100_000) {
    throw new TypeError('Expected a tile coordinate');
  }
  return value;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`Expected ${what}`);
  }
  return value as Record<string, unknown>;
}

/** A tile to drop on, or null to put the villager back. */
export function toTileOrNull(value: unknown): { x: number; y: number } | null {
  if (value === null) {
    return null;
  }
  const r = record(value, 'a tile or null');
  return { x: tile(r['x']), y: tile(r['y']) };
}

/** A tile the editor points at. */
export function toTilePoint(value: unknown): TilePoint {
  const r = record(value, 'a tile');
  return { x: tile(r['x']), y: tile(r['y']) };
}

/** The most tiles one paint call may carry: a long fast drag between two samples, not a whole map. */
const MAX_PAINT_TILES = 2000;

/** The tiles of one paint call, each checked like any tile the editor points at. */
export function toTileList(value: unknown): TilePoint[] {
  if (!Array.isArray(value) || value.length > MAX_PAINT_TILES) {
    throw new TypeError('Expected a list of tiles');
  }
  return value.map(toTilePoint);
}

export function toTimeOfDayChoice(value: unknown): TimeOfDayChoice {
  if (value === 'automatic' || value === 'dawn' || value === 'day' || value === 'dusk' || value === 'night') return value;
  throw new TypeError('Expected a time of day choice');
}

const WEATHER_CHOICES: readonly WeatherChoice[] = ['automatic', 'clear', 'cloudy', 'rain', 'storm', 'fog'];

/** The sky menu's choice: one of the known weathers, or `automatic`. */
export function toWeatherChoice(value: unknown): WeatherChoice {
  if (typeof value === 'string' && (WEATHER_CHOICES as readonly string[]).includes(value)) return value as WeatherChoice;
  throw new TypeError('Expected a weather choice');
}

/** The most tiles a placement may span in any direction; the simulation limits it further. */
const MAX_SPAN_TILES = 200;

function span(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_SPAN_TILES) {
    throw new TypeError('Expected a size in tiles');
  }
  return value;
}

/** Rebuilds an editor placement from checked fields only; the simulation validates the rest. */
export function toPlacement(value: unknown): EditorPlacement {
  const r = record(value, 'a placement');
  const out: { -readonly [K in keyof EditorPlacement]: EditorPlacement[K] } = { placeable: id(r['placeable']) };
  if (r['at'] !== undefined) out.at = toTilePoint(r['at']);
  if (r['from'] !== undefined) out.from = toTilePoint(r['from']);
  if (r['to'] !== undefined) out.to = toTilePoint(r['to']);
  if (r['along'] !== undefined) out.along = toTileList(r['along']);
  if (r['size'] !== undefined) {
    const size = record(r['size'], 'a size');
    out.size = { w: span(size['w']), h: span(size['h']) };
  }
  if (r['around'] !== undefined) {
    const around = record(r['around'], 'an area');
    out.around = { x0: tile(around['x0']), y0: tile(around['y0']), x1: tile(around['x1']), y1: tile(around['y1']) };
  }
  return out;
}

export function toGameMode(value: unknown): GameMode {
  if (value === 'survival' || value === 'creative') return value;
  throw new TypeError('Expected a game mode');
}

/** Rebuilds the request from checked fields only; the simulation validates the rest. */
export function toIntentRequest(value: unknown): WorldIntentRequest {
  const r = record(value, 'a world intent');
  const actionId = id(r['actionId']);
  const target = r['target'] === undefined ? undefined : toTarget(r['target']);
  const villagerId = r['villagerId'] === undefined ? undefined : id(r['villagerId']);
  return { actionId, ...(villagerId !== undefined ? { villagerId } : {}), ...(target !== undefined ? { target } : {}) };
}

function toTarget(value: unknown): WorldTarget {
  const r = record(value, 'an intent target');
  switch (r['type']) {
    case 'none':
      return { type: 'none' };
    case 'tile':
      return { type: 'tile', x: tile(r['x']), y: tile(r['y']) };
    case 'feature':
      return { type: 'feature', featureId: id(r['featureId']) };
    case 'villager':
      return { type: 'villager', villagerId: id(r['villagerId']) };
    default:
      throw new TypeError('Expected an intent target');
  }
}

/** Director commands from the view. Brain details are re-checked by the director service. */
export function toDirectorCommand(value: unknown): DirectorCommand {
  const r = record(value, 'a director command');
  switch (r['type']) {
    case 'play':
      return { type: 'play' };
    case 'pause':
      return { type: 'pause' };
    case 'instruct':
      return { type: 'instruct', text: str(r['text']).slice(0, 2000) };
    case 'remove-instruction':
      return { type: 'remove-instruction', id: id(r['id']) };
    case 'set-theme':
      return { type: 'set-theme', text: str(r['text']).slice(0, 2000) };
    case 'set-cadence': {
      const cadenceMs = r['cadenceMs'];
      // Null is Never: the orchestrator is off. A number is a pace, clamped later by the director.
      if (cadenceMs === null) return { type: 'set-cadence', cadenceMs: null };
      if (typeof cadenceMs !== 'number' || !Number.isFinite(cadenceMs)) {
        throw new TypeError('Expected a cadence in milliseconds');
      }
      return { type: 'set-cadence', cadenceMs };
    }
    case 'set-brain': {
      const brain = record(r['brain'], 'a director brain');
      const kind = brain['kind'];
      if (kind === 'scripted') return { type: 'set-brain', brain: { kind: 'scripted' } };
      if (kind === 'cloud' || kind === 'openai') return { type: 'set-brain', brain: { kind, model: str(brain['model']).slice(0, 200) } };
      if (kind === 'local') {
        return { type: 'set-brain', brain: { kind: 'local', baseUrl: str(brain['baseUrl']).slice(0, 200), model: str(brain['model']).slice(0, 200) } };
      }
      throw new TypeError('Expected a director brain');
    }
    default:
      throw new TypeError('Expected a director command');
  }
}

function toDecision(value: unknown): PermissionDecision {
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    if (record['behavior'] === 'allow') {
      return { behavior: 'allow' };
    }
    if (record['behavior'] === 'deny') {
      const message = record['message'];
      return typeof message === 'string' ? { behavior: 'deny', message: message.slice(0, 1000) } : { behavior: 'deny' };
    }
  }
  throw new TypeError('Expected a permission decision');
}

/**
 * Rebuilds an import request from checked fields only. It names a listed item by its id and
 * never carries a path: the main process finds the item in its own latest listing.
 */
export function toImportRequest(value: unknown): ImportRequest {
  const r = record(value, 'an import request');
  if (r['source'] === 'claude-code') {
    const sessionId = r['sessionId'];
    if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) throw new TypeError('Expected a Claude Code session id');
    const workspace = r['workspace'];
    if (workspace !== 'session-folder' && workspace !== 'village') throw new TypeError('Expected where the villager works');
    return { source: 'claude-code', sessionId, workspace };
  }
  if (r['source'] === 'claude-ai') return { source: 'claude-ai', conversationId: id(r['conversationId']) };
  throw new TypeError('Expected an import source');
}

/** Look presets are short lowercase ids; the core checks the preset is one it knows. */
const LOOK_PRESET = /^[a-z0-9_]{1,64}$/;
/** Longer chat titles are cut by the core anyway; this only bounds what crosses. */
const MAX_CHAT_TITLE = 500;

/** Rebuilds a villager patch from checked fields only; anything malformed is left out. */
export function toPatch(value: unknown): VillagerPatch {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('Expected a villager patch');
  }
  const record = value as Record<string, unknown>;
  const patch: { -readonly [K in keyof VillagerPatch]: VillagerPatch[K] } = {};
  if (typeof record['name'] === 'string') {
    patch.name = record['name'];
  }
  if (typeof record['model'] === 'string') {
    patch.model = record['model'];
  }
  const local = record['local'];
  if (typeof local === 'object' && local !== null && 'baseUrl' in local && typeof local.baseUrl === 'string') {
    patch.local = { baseUrl: local.baseUrl };
  }
  const provider = record['providerId'];
  if (typeof provider === 'string' && (PROVIDERS as readonly string[]).includes(provider)) {
    patch.providerId = provider as ProviderId;
  }
  const trust = record['trust'];
  if (typeof trust === 'string' && (TRUST_LEVELS as readonly string[]).includes(trust)) {
    patch.trust = trust as TrustLevel;
  }
  const look = record['look'];
  if (typeof look === 'object' && look !== null) {
    const preset = (look as Record<string, unknown>)['preset'];
    if (typeof preset === 'string' && LOOK_PRESET.test(preset)) {
      patch.look = { preset };
    }
  }
  const chatTitle = record['chatTitle'];
  if (typeof chatTitle === 'string') {
    patch.chatTitle = chatTitle.slice(0, MAX_CHAT_TITLE);
  }
  if (typeof record['sharesLibrary'] === 'boolean') {
    patch.sharesLibrary = record['sharesLibrary'];
  }
  return patch;
}
