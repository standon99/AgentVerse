import { randomUUID } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AgentEvent,
  AgentEventListener,
  AgentLibraryAccess,
  AgentRuntimeApi,
  AgentRuntimeOptions,
  PermissionDecision,
  PermissionRequestId,
  ProviderId,
  VillagerId,
  VillagerProfile,
} from '@agentverse/protocol';
import { IdleClaudeProcesses, type ScheduleIdle } from './claude/idle-processes.js';
import { ClaudeAgentProvider } from './claude/claude-provider.js';
import { PermissionBroker } from './permission-broker.js';
import { realDelay, type AgentProvider, type AgentSession } from './provider.js';
import { SimulatedAgentProvider } from './simulated/simulated-provider.js';
import { PathResolver } from './trust/path-resolver.js';
import { TrustPolicy } from './trust/trust-policy.js';

export interface AgentRuntimeDeps {
  readonly providers: readonly AgentProvider[];
  readonly policy: TrustPolicy;
  /** Denied to every villager at every trust level. */
  readonly protectedDirs: readonly string[];
  /** The host app's data folders: protected, except for a villager's own workspace inside them. */
  readonly appDataDirs?: readonly string[];
  readonly scheduleIdle?: ScheduleIdle;
  readonly newId?: () => string;
  /** The village library, handed to every session; each provider checks `enabledFor` per turn. */
  readonly library?: AgentLibraryAccess;
  readonly claudePids?: Set<number>;
}

interface LiveVillager {
  readonly session: AgentSession;
  readonly providerId: ProviderId;
  readonly model: string;
  readonly workspaceDir: string;
  /** Mutable so trust changes reach the permission broker on the next tool call. */
  profile: VillagerProfile;
  busy: boolean;
}

/**
 * One live session per villager, a provider chosen by `profile.providerId`, and a single
 * permission path shared by every provider. Knows nothing about the village or the screen.
 */
export class AgentRuntime implements AgentRuntimeApi {
  private readonly listeners = new Set<AgentEventListener>();
  private readonly live = new Map<VillagerId, LiveVillager>();
  /** Villagers whose session is being opened, so a second prompt in that window is refused. */
  private readonly opening = new Set<VillagerId>();
  /** Provider session ids seen this run, so a reopened session resumes even before the host saves the id. */
  private readonly knownSessions = new Map<VillagerId, { providerId: ProviderId; sessionId: string }>();
  private readonly providers: ReadonlyMap<ProviderId, AgentProvider>;
  private readonly newId: () => string;
  private disposed = false;
  private readonly idleClaude: IdleClaudeProcesses;
  private readonly claudePids: Set<number>;

  /** Returns Claude Code program ids for the host performance sampler. */
  claudeProcessIds(): readonly number[] {
    return [...this.claudePids];
  }

  constructor(private readonly deps: AgentRuntimeDeps) {
    this.providers = new Map(deps.providers.map((p) => [p.id, p]));
    this.claudePids = deps.claudePids ?? new Set();
    this.idleClaude = new IdleClaudeProcesses(deps.scheduleIdle);
    this.newId = deps.newId ?? randomUUID;
  }

  async sendPrompt(profile: VillagerProfile, prompt: string): Promise<void> {
    if (this.disposed) throw new Error('The agent runtime has been disposed.');
    if (this.isBusy(profile.id)) throw new Error(`${profile.name} is already working on something.`);
    this.opening.add(profile.id);
    this.idleClaude.remove(profile.id);
    let villager: LiveVillager;
    try {
      villager = await this.sessionFor(profile);
    } finally {
      this.opening.delete(profile.id);
    }
    villager.profile = { ...profile };
    villager.busy = true;
    // Not awaited: sendPrompt resolves once the turn is accepted; progress arrives as events.
    void villager.session.runTurn(prompt).catch((err: unknown) => {
      // Providers promise never to reject; if one does, the turn must still end.
      if (villager.busy) {
        this.emit({ type: 'error', villagerId: profile.id, code: 'unknown', message: errorText(err) });
        this.emit({ type: 'turn-finished', villagerId: profile.id, result: { status: 'failed', errorMessage: errorText(err) } });
      }
    });
  }

  resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): void {
    this.live.get(villagerId)?.session.resolvePermission(requestId, decision);
  }

  async interrupt(villagerId: VillagerId): Promise<void> {
    await this.live.get(villagerId)?.session.interrupt();
  }

  async sleep(villagerId: VillagerId): Promise<void> {
    const villager = this.live.get(villagerId);
    if (villager === undefined) return;
    this.live.delete(villagerId);
    this.idleClaude.remove(villagerId);
    await villager.session.close();
  }

  isBusy(villagerId: VillagerId): boolean {
    return this.opening.has(villagerId) || this.live.get(villagerId)?.busy === true;
  }

  onEvent(listener: AgentEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const all = [...this.live.keys()];
    await Promise.allSettled(all.map((id) => this.sleep(id)));
    this.listeners.clear();
  }

  private async sessionFor(profile: VillagerProfile): Promise<LiveVillager> {
    const existing = this.live.get(profile.id);
    if (
      existing !== undefined &&
      existing.providerId === profile.providerId &&
      existing.model === profile.model &&
      existing.workspaceDir === profile.workspaceDir &&
      ((profile.providerId !== 'local' && profile.providerId !== 'openai') || (
        existing.profile.local?.baseUrl === profile.local?.baseUrl &&
        existing.profile.name === profile.name &&
        profile.sessionId === this.knownSessions.get(profile.id)?.sessionId
      ))
    ) {
      return existing;
    }
    if (existing !== undefined) await this.sleep(profile.id);

    const provider = this.providers.get(profile.providerId);
    if (provider === undefined) throw new Error(`No agent provider is registered for "${profile.providerId}".`);

    const known = this.knownSessions.get(profile.id);
    // Changing provider clears the text conversation's resume id in the saved profile.
    const useKnownSession = profile.providerId !== 'local' && profile.providerId !== 'openai';
    const resumeSessionId = useKnownSession && known?.providerId === profile.providerId ? known.sessionId : profile.sessionId;

    // The villager record is created before the session so the broker can read its current trust.
    const holder: { villager?: LiveVillager } = {};
    const permissions = new PermissionBroker({
      villagerId: profile.id,
      policy: this.deps.policy,
      context: () => {
        const current = holder.villager?.profile ?? profile;
        return {
          workspaceDir: current.workspaceDir,
          trust: current.trust,
          protectedDirs: this.deps.protectedDirs,
          appDataDirs: this.deps.appDataDirs ?? [],
        };
      },
      emit: (event) => this.emit(event),
      newId: this.newId,
    });
    const session = await provider.openSession({
      profile: { ...profile },
      ...(resumeSessionId !== undefined ? { resumeSessionId } : {}),
      emit: (event) => this.fromProvider(profile.id, profile.providerId, event),
      permissions,
      ...(profile.providerId === 'claude' ? {
        onProcessIdle: (stop: (() => void) | undefined) => {
          if (this.live.get(profile.id) !== holder.villager) return;
          if (stop === undefined) this.idleClaude.remove(profile.id);
          else if (!this.isBusy(profile.id)) this.idleClaude.add(profile.id, stop);
        },
      } : {}),
      ...(this.deps.library !== undefined ? { library: this.deps.library } : {}),
    });
    const villager: LiveVillager = {
      session,
      providerId: profile.providerId,
      model: profile.model,
      workspaceDir: profile.workspaceDir,
      profile: { ...profile },
      busy: false,
    };
    holder.villager = villager;
    this.live.set(profile.id, villager);
    return villager;
  }

  private fromProvider(villagerId: VillagerId, providerId: ProviderId, event: AgentEvent): void {
    if (event.type === 'session') this.knownSessions.set(villagerId, { providerId, sessionId: event.sessionId });
    if (event.type === 'turn-finished') {
      // Cleared before listeners run, so a listener may send the next prompt straight away.
      const villager = this.live.get(villagerId);
      if (villager !== undefined) villager.busy = false;
    }
    this.emit(event);
  }

  private emit(event: AgentEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A broken listener must not break the runtime or starve the other listeners.
      }
    }
  }
}

/** Default wiring: simulated and Claude providers, real timers, the real SDK. */
export const createAgentRuntime = (options: AgentRuntimeOptions, additionalProviders: readonly AgentProvider[] = []): AgentRuntime => {
  const homeDir = os.homedir();
  const claudePids = new Set<number>();
  return new AgentRuntime({
    claudePids,
    providers: [
      new SimulatedAgentProvider({ dataDir: options.dataDir, delay: realDelay }),
      new ClaudeAgentProvider({
        dataDir: options.dataDir,
        getApiKey: () => options.getApiKey(),
        processIds: claudePids,
        ...(options.claudeExecutablePath !== undefined ? { executablePath: options.claudeExecutablePath } : {}),
      }),
      ...additionalProviders,
    ],
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(homeDir)),
    protectedDirs: defaultProtectedDirs(options.dataDir, homeDir),
    appDataDirs: (options.protectedDirs ?? []).map((dir) => path.resolve(dir)),
    ...(options.library !== undefined ? { library: options.library } : {}),
  });
};

/** The runtime's own data (key store, database, every villager's sessions) and the user's Claude Code config. */
export function defaultProtectedDirs(dataDir: string, homeDir: string): string[] {
  return [path.resolve(dataDir), path.join(homeDir, '.claude')];
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
