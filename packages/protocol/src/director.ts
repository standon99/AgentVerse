/**
 * The orchestrator ("director") as the view sees it. It lives in the core; the view shows its
 * state and sends commands. Times are wall-clock milliseconds since the epoch.
 */

/** Which planner the director uses. */
export type DirectorBrain =
  /** A keyword planner in the app: free, offline, follows simple instructions. */
  | { readonly kind: 'scripted' }
  /** Claude through the API, using the key stored in settings. */
  | { readonly kind: 'cloud'; readonly model: string }
  /** A local server speaking the OpenAI chat-completions API (Ollama, llama.cpp, LM Studio). */
  | { readonly kind: 'openai'; readonly model: string }
  | { readonly kind: 'local'; readonly baseUrl: string; readonly model: string };

export type DirectorStateName = 'off' | 'paused' | 'hidden' | 'limited' | 'planning' | 'waiting';

export interface DirectorInstructionView {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
  /** Director tasks finished since it was given, by action id. */
  readonly progress: Readonly<Record<string, number>>;
}

/** What happened to one intent of the latest plan. */
export interface DirectorOutcomeView {
  /** "Mia: chop_tree at forest_2". */
  readonly intent: string;
  readonly status: 'accepted' | 'rejected' | 'repeat';
  readonly message: string;
}

export interface DirectorPlanView {
  readonly at: number;
  readonly note: string;
  readonly outcomes: readonly DirectorOutcomeView[];
}

export interface DirectorUsageView {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** Null when a model without a known price was used. */
  readonly estimatedCostUsd: number | null;
  readonly tokensToday: number;
  /** When the price list was last checked, so the estimate can be judged. */
  readonly pricesChecked: string;
}

export interface DirectorView {
  readonly state: DirectorStateName;
  readonly playing: boolean;
  /** Label of the model in use ("scripted", "claude-haiku-5-5", "local qwen3.5:4b"). */
  readonly model: string;
  readonly brain: DirectorBrain;
  /** When it next looks at the world on its own; null while off, paused or hidden. */
  readonly nextCheckAt: number | null;
  readonly runningTasks: number;
  readonly buildingPlacements: number;
  /** Set while an hourly call limit or a daily token budget holds it back. */
  readonly limit: string | null;
  /**
   * How often it may look, in milliseconds. Null means Never: the orchestrator is off and must
   * not plan, call a model, assign work or spend anything until a real pace is chosen.
   */
  readonly cadenceMs: number | null;
  readonly theme: string;
  readonly instructions: readonly DirectorInstructionView[];
  readonly lastPlan: DirectorPlanView | null;
  readonly usage: DirectorUsageView;
  /** The latest thing worth telling the user: an error, a skip reason or a limit. */
  readonly lastMessage: { readonly at: number; readonly text: string; readonly tone: 'info' | 'error' } | null;
}

export type DirectorCommand =
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'instruct'; readonly text: string }
  | { readonly type: 'remove-instruction'; readonly id: string }
  | { readonly type: 'set-theme'; readonly text: string }
  | { readonly type: 'set-cadence'; readonly cadenceMs: number | null }
  | { readonly type: 'set-brain'; readonly brain: DirectorBrain };
