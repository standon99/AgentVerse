import type { VillagerId } from './villager.js';

export type PermissionRequestId = string;

/** A tool call that is waiting for the user's decision. */
export interface PermissionRequest {
  readonly id: PermissionRequestId;
  /** Provider tool name, for example "Bash" or "Write". */
  readonly toolName: string;
  /** One line a person can read at a glance, for example "Run: npm test". */
  readonly summary: string;
  /** Optional longer detail such as the full command or the file path and diff. */
  readonly detail?: string;
  readonly risk: 'safe' | 'risky';
}

export type PermissionDecision =
  | { readonly behavior: 'allow' }
  | { readonly behavior: 'deny'; readonly message?: string };

export interface TurnResult {
  readonly status: 'completed' | 'interrupted' | 'failed';
  readonly costUsd?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly errorMessage?: string;
}

export type AgentErrorCode = 'no-credentials' | 'auth' | 'provider' | 'unknown';

/** What a status line describes, so the view can pick an icon or animation. */
export type StatusKind = 'thinking' | 'tool' | 'info';

/**
 * Everything an agent tells the rest of the app. Providers emit these; nothing else about a
 * provider is visible outside the agents package.
 */
export type AgentEvent =
  | { readonly type: 'turn-started'; readonly villagerId: VillagerId }
  /** A short line for the speech bubble: a thinking summary or what tool is running. */
  | { readonly type: 'status'; readonly villagerId: VillagerId; readonly kind: StatusKind; readonly text: string }
  /** Incremental assistant text as it is produced. */
  | { readonly type: 'text-delta'; readonly villagerId: VillagerId; readonly text: string }
  /** A completed assistant message. Its text equals the deltas that preceded it. */
  | { readonly type: 'message'; readonly villagerId: VillagerId; readonly text: string }
  | { readonly type: 'permission-request'; readonly villagerId: VillagerId; readonly request: PermissionRequest }
  | {
      readonly type: 'permission-resolved';
      readonly villagerId: VillagerId;
      readonly requestId: PermissionRequestId;
      readonly decision: PermissionDecision;
      /** True when the trust policy decided without asking the user. */
      readonly automatic: boolean;
    }
  /** The provider session id became known or changed. The host persists it for resume. */
  | { readonly type: 'session'; readonly villagerId: VillagerId; readonly sessionId: string }
  | { readonly type: 'turn-finished'; readonly villagerId: VillagerId; readonly result: TurnResult }
  | { readonly type: 'error'; readonly villagerId: VillagerId; readonly code: AgentErrorCode; readonly message: string }
  /** The agent started a helper agent (Claude Code's Agent or Task tool). `subagentId` is the starting tool call's id. */
  | {
      readonly type: 'subagent-started';
      readonly villagerId: VillagerId;
      readonly subagentId: string;
      /** The short task description the agent gave the helper. */
      readonly title: string;
      readonly subagentType?: string;
    }
  /** One line of what a helper is doing, described by the tool describer ("Reading src/app.ts"); never file contents or output. */
  | { readonly type: 'subagent-activity'; readonly villagerId: VillagerId; readonly subagentId: string; readonly text: string }
  /** A helper finished, or its turn ended. Providers finish every open helper before `turn-finished`. */
  | { readonly type: 'subagent-finished'; readonly villagerId: VillagerId; readonly subagentId: string };

export type AgentEventListener = (event: AgentEvent) => void;
