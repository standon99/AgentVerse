import type { IpcMainInvokeEvent } from 'electron';
import {
  IPC,
  type AgentEvent,
  type AppSnapshot,
  type PermissionDecision,
  type ProviderId,
  type TrustLevel,
  type VillageBridge,
  type VillagerPatch,
} from '@agent-village/protocol';

/** The slice of Electron's `ipcMain` the router uses. */
export interface IpcRegistrar {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

/** Where pushed messages go: the village window, if it is open. */
export interface RendererSink {
  send(channel: string, payload: AgentEvent | AppSnapshot): void;
  /** True when the invoke came from our own window's top frame. */
  isTrusted(event: IpcMainInvokeEvent): boolean;
}

type InvokeChannel = Exclude<(typeof IPC)[keyof typeof IPC], typeof IPC.agentEvent | typeof IPC.snapshot>;

/**
 * Maps every invoke channel onto the village service and pushes events and snapshots to the
 * window. Arguments from the renderer are treated as untrusted and validated here.
 */
export class IpcRouter {
  private readonly unsubscribers: (() => void)[] = [];
  private readonly channels: InvokeChannel[] = [];

  constructor(
    private readonly ipc: IpcRegistrar,
    private readonly service: VillageBridge,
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

    this.unsubscribers.push(
      this.service.onAgentEvent((event) => this.sink.send(IPC.agentEvent, event)),
      this.service.onSnapshot((snapshot) => this.sink.send(IPC.snapshot, snapshot)),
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
