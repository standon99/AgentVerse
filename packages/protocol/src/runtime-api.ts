import type { AgentEventListener, PermissionDecision, PermissionRequestId } from './agent-events.js';
import type { AgentLibraryAccess } from './library.js';
import type { VillagerId, VillagerProfile } from './villager.js';

export interface AgentRuntimeOptions {
  /** App-owned directory for provider state: session stores and provider configuration. */
  readonly dataDir: string;
  /**
   * The host app's own data folders. No villager may read or write them at any trust level,
   * except its own workspace when that lies inside one of them. `dataDir` itself is always
   * protected with no exemption.
   */
  readonly protectedDirs?: readonly string[];
  /**
   * Returns the user's API key, or undefined when none is stored. Called for every turn and
   * never cached, so removing the key takes effect immediately.
   */
  getApiKey(): Promise<string | undefined>;
  /**
   * Absolute path of the Claude Code executable to start. Leave undefined to let the Agent SDK
   * find the one in its platform package, which works from a normal install. A packaged app
   * must set it, because that copy sits outside the app archive, where the SDK does not look.
   */
  readonly claudeExecutablePath?: string;
  /** The village library, for villagers who share library facts. Without it no agent gets library tools. */
  readonly library?: AgentLibraryAccess;
}

/**
 * The only surface the rest of the app uses to talk to agents. It knows nothing about the
 * village, the screen or the operating system.
 */
export interface AgentRuntimeApi {
  /**
   * Start a turn for this villager, opening or resuming its session when needed.
   * Resolves once the turn has been accepted, not when it ends; progress arrives as events.
   * Rejects when a turn is already running for the villager.
   */
  sendPrompt(profile: VillagerProfile, prompt: string): Promise<void>;
  /** Answer a pending permission request. Unknown ids are ignored. */
  resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): void;
  /** Stop the running turn, if any. */
  interrupt(villagerId: VillagerId): Promise<void>;
  /** Close the villager's live process, if any. The session stays resumable. */
  sleep(villagerId: VillagerId): Promise<void>;
  /** True while a turn is running for this villager. */
  isBusy(villagerId: VillagerId): boolean;
  /** Subscribe to events from every villager. Returns an unsubscribe function. */
  onEvent(listener: AgentEventListener): () => void;
  /** Stop everything. The runtime cannot be used afterwards. */
  dispose(): Promise<void>;
}

/** Signature of the factory exported by the agents package. */
export type CreateAgentRuntime = (options: AgentRuntimeOptions) => AgentRuntimeApi;
