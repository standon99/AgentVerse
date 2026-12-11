import type { AgentEvent, AgentLibraryAccess, PermissionDecision, PermissionRequestId, ProviderId, VillagerProfile } from '@agentverse/protocol';
import type { PermissionBroker } from './permission-broker.js';

/** Everything a provider needs to open a session. Internal to this package. */
export interface OpenSessionParams {
  /**
   * The villager as it was when the session opened. The runtime reopens the session when the
   * provider, model or workspace changes; trust changes reach the broker without a reopen.
   */
  readonly profile: Readonly<VillagerProfile>;
  /** Resume this provider session when set. A provider ignores ids it did not issue. */
  readonly resumeSessionId?: string;
  /** Where the provider reports. Events must carry `profile.id` as their villager id. */
  readonly emit: (event: AgentEvent) => void;
  /** The only way a provider may get a tool call approved. */
  readonly permissions: PermissionBroker;
  /** The village library, when the host has one. Check `enabledFor` before offering it: off means off. */
  readonly library?: AgentLibraryAccess;
  /** Reports when a Claude program becomes eligible for idle eviction, or starts work again. */
  readonly onProcessIdle?: (stop: (() => void) | undefined) => void;
}

/** Opens or resumes conversations for one kind of agent. */
export interface AgentProvider {
  readonly id: ProviderId;
  openSession(params: OpenSessionParams): Promise<AgentSession>;
}

/** One villager's live conversation. */
export interface AgentSession {
  /**
   * Runs one turn. Emits `turn-started` first and `turn-finished` last, and resolves after
   * `turn-finished`. Never rejects: failures become `error` and a failed `turn-finished`.
   */
  runTurn(prompt: string): Promise<void>;
  /** Answers a pending permission request. Returns false for unknown ids. */
  resolvePermission(requestId: PermissionRequestId, decision: PermissionDecision): boolean;
  /** Stops the running turn, which then finishes as interrupted. */
  interrupt(): Promise<void>;
  /** Ends any process behind the session. The conversation stays resumable. */
  close(): Promise<void>;
}

/** Waits `ms` milliseconds. Injected so tests never wait on real timers. */
export type Delay = (ms: number) => Promise<void>;

export const realDelay: Delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
