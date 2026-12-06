export type VillagerId = string;

/** Which agent implementation backs a villager. */
export type ProviderId = 'simulated' | 'claude';

/**
 * How much a villager may do without asking.
 * - ask-always: every write, command and network call needs approval; reads inside the workspace do not.
 * - ask-risky: routine work inside the workspace is automatic; risky actions need approval.
 * - free-rein: nothing asks, but the workspace boundary and the hard deny list still apply.
 */
export type TrustLevel = 'ask-always' | 'ask-risky' | 'free-rein';

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';

export interface VillagerProfile {
  readonly id: VillagerId;
  name: string;
  providerId: ProviderId;
  /** Model identifier passed to the provider. Ignored by the simulated provider. */
  model: string;
  trust: TrustLevel;
  /** Absolute path of the folder this villager works in. */
  workspaceDir: string;
  /** Provider session to resume. Undefined until the first turn has started. */
  sessionId?: string;
  /** ISO 8601 timestamps. */
  createdAt: string;
  lastActiveAt: string;
}
