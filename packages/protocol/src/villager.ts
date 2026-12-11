import { claudeModelIds } from './models.js';
import type { ImportOrigin } from './chat-import.js';
import type { SharedContextNote } from './shared-context.js';

export type VillagerId = string;

/** Which agent implementation backs a villager. */
export type ProviderId = 'simulated' | 'claude' | 'local' | 'openai';

/**
 * How much a villager may do without asking.
 * - ask-always: every write, command and network call needs approval; reads inside the workspace do not.
 * - ask-risky: routine work inside the workspace is automatic; risky actions need approval.
 * - free-rein: nothing asks, but the workspace boundary and the hard deny list still apply.
 */
export type TrustLevel = 'ask-always' | 'ask-risky' | 'free-rein';

/** Default Claude model for a villager. */
export const DEFAULT_CLAUDE_MODEL = claudeModelIds.opus;

/**
 * How a villager looks. Names one of the asset manifest's preset looks ("knight", "farmer"); the
 * view composes the sprite from that preset's layered parts. A preset id rather than the full
 * part list, so improving a preset's art improves every villager wearing it.
 */
export interface VillagerLook {
  readonly preset: string;
}

/**
 * A short line saying what a villager's conversation is about. `automatic` titles come from the
 * first prompt; a `manual` one was typed by the user and is never replaced automatically.
 */
export interface ChatTitle {
  readonly text: string;
  readonly source: 'automatic' | 'manual';
}

export interface VillagerProfile {
  readonly id: VillagerId;
  name: string;
  providerId: ProviderId;
  /** Model identifier passed to the provider. Ignored by the simulated provider. */
  model: string;
  /** OpenAI-compatible endpoint for the local provider. */
  local?: { readonly baseUrl: string };
  trust: TrustLevel;
  /**
   * Optional only so profiles written before looks existed still load; the core assigns one to
   * every villager at start-up, and the view falls back to a plain look if it is ever missing.
   */
  look?: VillagerLook;
  /** Absolute path of the folder this villager works in. */
  workspaceDir: string;
  /** Provider session to resume. Undefined until the first turn has started. */
  sessionId?: string;
  /** What the conversation is about, for the town register. Undefined until the first prompt. */
  chatTitle?: ChatTitle;
  /** Briefing notes other villagers shared that the next prompt will carry, oldest first, at most three. Absent when there are none. */
  pendingContext?: readonly SharedContextNote[];
  /** Reads the village library at the start of each turn and may add facts to it. Absent (older saves) means off. */
  sharesLibrary?: boolean;
  /** The conversation this villager was imported from, so it is never imported twice. Absent for everyone else. */
  importedFrom?: ImportOrigin;
  /** ISO 8601 timestamps. */
  createdAt: string;
  lastActiveAt: string;
}
