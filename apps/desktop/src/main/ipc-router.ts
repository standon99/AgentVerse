import type { IpcMainInvokeEvent } from 'electron';
import {
  IPC,
  PUSH_CHANNELS,
  type AgentEvent,
  type AppBridge,
  type AppSnapshot,
  type DirectorCommand,
  type DirectorView,
  type PermissionDecision,
  type ProviderId,
  type TrustLevel,
  type VillagerPatch,
  type WorldIntentRequest,
  type WorldTarget,
  type WorldUpdate,
} from '@agent-village/protocol';

/** The slice of Electron's `ipcMain` the router uses. */
export interface IpcRegistrar {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

/** Anything the main process pushes to the view. */
export type PushPayload = AgentEvent | AppSnapshot | WorldUpdate | DirectorView;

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
    private readonly service: AppBridge,
    private readonly sink: RendererSink,
  ) {}

  register(): void {
    this.handle(IPC.getSnapshot, () => this.service.getSnapshot());
    this.handle(IPC.sendPrompt, (id, text) => this.service.sendPrompt(str(id), str(text)));
    this.handle(IPC.resolvePermission, (id, requestId, decision) =>
      this.service.resolvePermission(str(id), str(requestId), toDecision(decision)),
    );
    this.handle(IPC.interrupt, (id) => this.service.interrupt(str(id)));
    this.handle(IPC.wake, (id) => this.service.wake(str(id)));
    this.handle(IPC.markResultSeen, (id) => this.service.markResultSeen(str(id)));
    this.handle(IPC.updateVillager, (id, patch) => this.service.updateVillager(str(id), toPatch(patch)));
    this.handle(IPC.setApiKey, (key) => this.service.setApiKey(str(key)));
    this.handle(IPC.clearApiKey, () => this.service.clearApiKey());
    this.handle(IPC.getWorld, () => this.service.getWorld());
    this.handle(IPC.submitIntent, (request) => this.service.submitIntent(toIntentRequest(request)));
    this.handle(IPC.cancelTask, (id) => this.service.cancelTask(str(id)));
    this.handle(IPC.pickUpVillager, (villagerId) => this.service.pickUpVillager(id(villagerId)));
    this.handle(IPC.dropVillager, (villagerId, at) => this.service.dropVillager(id(villagerId), toTileOrNull(at)));
    this.handle(IPC.setViewVisible, (visible) => this.service.setViewVisible(bool(visible)));
    this.handle(IPC.getDirector, () => this.service.getDirector());
    this.handle(IPC.directorCommand, (command) => this.service.directorCommand(toDirectorCommand(command)));

    this.unsubscribers.push(
      this.service.onAgentEvent((event) => this.sink.send(IPC.agentEvent, event)),
      this.service.onSnapshot((snapshot) => this.sink.send(IPC.snapshot, snapshot)),
      this.service.onWorldUpdate((update) => this.sink.send(IPC.worldUpdate, update)),
      this.service.onDirectorUpdate((view) => this.sink.send(IPC.directorUpdate, view)),
    );
  }

  dispose(): void {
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

const PROVIDERS: readonly ProviderId[] = ['simulated', 'claude'];
const TRUST_LEVELS: readonly TrustLevel[] = ['ask-always', 'ask-risky', 'free-rein'];
const MAX_TEXT = 100_000;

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
      if (typeof cadenceMs !== 'number' || !Number.isFinite(cadenceMs)) {
        throw new TypeError('Expected a cadence in milliseconds');
      }
      return { type: 'set-cadence', cadenceMs };
    }
    case 'set-brain': {
      const brain = record(r['brain'], 'a director brain');
      const kind = brain['kind'];
      if (kind === 'scripted') return { type: 'set-brain', brain: { kind: 'scripted' } };
      if (kind === 'cloud') return { type: 'set-brain', brain: { kind: 'cloud', model: str(brain['model']).slice(0, 200) } };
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

function toPatch(value: unknown): VillagerPatch {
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
  const provider = record['providerId'];
  if (typeof provider === 'string' && (PROVIDERS as readonly string[]).includes(provider)) {
    patch.providerId = provider as ProviderId;
  }
  const trust = record['trust'];
  if (typeof trust === 'string' && (TRUST_LEVELS as readonly string[]).includes(trust)) {
    patch.trust = trust as TrustLevel;
  }
  return patch;
}
