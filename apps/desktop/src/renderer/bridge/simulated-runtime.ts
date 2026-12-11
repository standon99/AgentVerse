import {
  simulatedLibraryReply,
  userMessageOf,
  type AgentEvent,
  type AgentLibraryAccess,
  type AgentEventListener,
  type AgentRuntimeApi,
  type PermissionDecision,
  type PermissionRequest,
  type PermissionRequestId,
  type VillagerId,
  type VillagerProfile,
} from '@agentverse/protocol';

/** A cancellable delay. Injected so the script could run on a fake clock. */
export interface Timer {
  after(ms: number, callback: () => void): () => void;
}

export const browserTimer: Timer = {
  after(ms, callback) {
    const handle = setTimeout(callback, ms);
    return () => clearTimeout(handle);
  },
};

class Interrupted extends Error {}

interface Turn {
  readonly cancels: Set<() => void>;
  interrupted: boolean;
  pending: { readonly request: PermissionRequest; resolve(decision: PermissionDecision): void } | undefined;
}

/** Words in a prompt that make the simulated agent ask before acting. */
const RISKY = /\b(write|run|delete|remove|install|execute)\b/i;
/** Words that get a long, multi-paragraph reply, to exercise streaming into a scrolled view. */
const LONG = /\b(long|explain|plan|story)\b/i;
/** Words that make the simulated agent start two helper agents (ghosts beside the villager). */
const DELEGATE = /\b(delegate|subagents?)\b/i;

/**
 * The helpers' script, in the same words the agents package's describer uses: each step waits,
 * then starts, reports on or finishes one of the two helpers.
 */
const HELPER_TITLES = [
  { title: 'Survey the workspace', subagentType: 'Explore' },
  { title: 'Check the tests', subagentType: 'general-purpose' },
] as const;
/** Paced slowly enough (about 23 seconds) that the ghosts can be watched and hovered. */
const HELPER_STEPS: readonly { readonly waitMs: number; readonly helper: 0 | 1; readonly text: string | 'start' | 'finish' }[] = [
  { waitMs: 0, helper: 0, text: 'start' },
  { waitMs: 600, helper: 0, text: 'Looking for **/*.md' },
  { waitMs: 1500, helper: 1, text: 'start' },
  { waitMs: 600, helper: 1, text: 'Reading package.json' },
  { waitMs: 3000, helper: 0, text: 'Reading notes.md' },
  { waitMs: 3000, helper: 1, text: 'Running: npm test' },
  { waitMs: 3500, helper: 0, text: 'Searching for TODO' },
  { waitMs: 3500, helper: 1, text: 'Reading test-report.txt' },
  { waitMs: 5000, helper: 0, text: 'finish' },
  { waitMs: 2500, helper: 1, text: 'finish' },
];

function longReply(prompt: string): string {
  return [
    `You asked: "${truncate(prompt, 80)}". Here is a longer answer, so you can watch it stream in and scroll.`,
    'First, I would read through the workspace to see what is already there: notes, code, anything half-finished. Most tasks go faster once I know what exists and what the conventions are.',
    'Second, I would make a short plan and tell you about anything risky before doing it, such as deleting files or running commands that change things. You can allow or deny each of those.',
    'Third, I would do the work in small steps, checking each one, and keep a note of what changed so the summary at the end is accurate.',
    'I am the simulated villager, so none of this really happened. A Claude villager would do it for real, inside its own workspace folder only.',
  ].join('\n\n');
}

/**
 * A pretend agent for the browser preview. It follows the same event contract as the real
 * runtime: streams status and text, asks permission for risky-sounding prompts, reports a
 * result, and can be interrupted. Nothing real happens and no network is used.
 */
export class SimulatedAgentRuntime implements AgentRuntimeApi {
  private readonly listeners = new Set<AgentEventListener>();
  private readonly turns = new Map<VillagerId, Turn>();
  private nextId = 1;

  constructor(
    private readonly timer: Timer,
    private readonly hasApiKey: () => boolean,
    /** The village library, for villagers who share library facts. */
    private readonly library?: AgentLibraryAccess,
    private readonly hasOpenAiKey: () => boolean = () => false,
  ) {}

  async sendPrompt(profile: VillagerProfile, prompt: string): Promise<void> {
    if (this.turns.has(profile.id)) {
      throw new Error(`${profile.name} is already working`);
    }
    if (profile.providerId === 'claude' && !this.hasApiKey()) {
      throw new Error('No API key is stored. Add one in Town hall Settings, or switch the provider to Simulated.');
    }
    if (profile.providerId === 'openai' && !this.hasOpenAiKey()) {
      throw new Error('No OpenAI API key is stored. Add one in Town hall Settings.');
    }
    const turn: Turn = { cancels: new Set(), interrupted: false, pending: undefined };
    this.turns.set(profile.id, turn);
    // Accepted now; the turn itself runs in the background, like the real runtime.
    void this.runTurn(profile, prompt, turn).finally(() => this.turns.delete(profile.id));
  }

  resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): void {
    const pending = this.turns.get(villagerId)?.pending;
    if (pending && pending.request.id === requestId) {
      pending.resolve(decision);
    }
  }

  async interrupt(villagerId: VillagerId): Promise<void> {
    const turn = this.turns.get(villagerId);
    if (!turn) {
      return;
    }
    turn.interrupted = true;
    turn.cancels.forEach((cancel) => cancel());
  }

  async sleep(): Promise<void> {}

  isBusy(villagerId: VillagerId): boolean {
    return this.turns.has(villagerId);
  }

  onEvent(listener: AgentEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async dispose(): Promise<void> {
    for (const id of [...this.turns.keys()]) {
      await this.interrupt(id);
    }
    this.listeners.clear();
  }

  private emit(event: AgentEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }

  private async runTurn(profile: VillagerProfile, received: string, turn: Turn): Promise<void> {
    const villagerId = profile.id;
    // Shared notes ride in front of what the user typed; the pretend agent answers only the latter.
    const prompt = userMessageOf(received);
    this.emit({ type: 'turn-started', villagerId });
    try {
      if (!profile.sessionId) {
        this.emit({ type: 'session', villagerId, sessionId: `simulated-${villagerId}-${Date.now()}` });
      }
      if (profile.providerId === 'local' || profile.providerId === 'openai') {
        const service = profile.providerId === 'openai' ? 'OpenAI' : 'a local model server';
        const reply = `You asked: "${truncate(prompt, 120)}". The browser preview cannot reach ${service}, so this reply is simulated.`;
        // A local model can read the library but not add to it.
        await this.finishReply(turn, villagerId, prompt, reply + simulatedLibraryReply(received, prompt, villagerId, this.library, false), profile.providerId === 'openai');
        return;
      }
      // Helpers start at once, so the preview's `subagents` scenario opens with its ghosts out.
      if (DELEGATE.test(prompt)) {
        await this.runHelpers(turn, villagerId);
      }
      await this.wait(turn, 700);
      this.emit({ type: 'status', villagerId, kind: 'thinking', text: `Thinking about "${truncate(prompt, 40)}"` });
      await this.wait(turn, 1200);
      this.emit({ type: 'status', villagerId, kind: 'tool', text: 'Reading files in the workspace' });
      await this.wait(turn, 1000);

      this.emit({ type: 'status', villagerId, kind: 'tool', text: 'Checking notes.md' });
      await this.wait(turn, 800);

      let reply = LONG.test(prompt)
        ? longReply(prompt)
        : `You asked: "${truncate(prompt, 120)}". I am the simulated villager, so nothing real happened, but a Claude villager would now work on this inside its own workspace folder and report back here.`;
      if (RISKY.test(prompt)) {
        const request = this.requestFor(prompt);
        let decision: PermissionDecision;
        if (profile.trust === 'free-rein') {
          decision = { behavior: 'allow' };
          this.emit({ type: 'permission-resolved', villagerId, requestId: request.id, decision, automatic: true });
        } else {
          this.emit({ type: 'permission-request', villagerId, request });
          decision = await this.askUser(turn, request);
          this.emit({ type: 'permission-resolved', villagerId, requestId: request.id, decision, automatic: false });
        }
        if (decision.behavior === 'allow') {
          this.emit({ type: 'status', villagerId, kind: 'tool', text: request.summary });
          await this.wait(turn, 1500);
          reply = `Done: ${request.summary.toLowerCase()} (simulated). Everything went fine, and nothing on your computer was touched.`;
        } else {
          reply = 'Understood. I left everything as it was.';
        }
      }

      await this.finishReply(turn, villagerId, received, reply + simulatedLibraryReply(received, prompt, villagerId, this.library));
    } catch (error) {
      if (error instanceof Interrupted) {
        this.emit({ type: 'turn-finished', villagerId, result: { status: 'interrupted' } });
      } else {
        const message = error instanceof Error ? error.message : String(error);
        this.emit({ type: 'error', villagerId, code: 'unknown', message });
        this.emit({ type: 'turn-finished', villagerId, result: { status: 'failed', errorMessage: message } });
      }
    }
  }

  private async finishReply(turn: Turn, villagerId: VillagerId, prompt: string, reply: string, priceUnknown = false): Promise<void> {
    await this.stream(turn, villagerId, reply);
    this.emit({ type: 'message', villagerId, text: reply });
    this.emit({
      type: 'turn-finished',
      villagerId,
      result: { status: 'completed', ...(priceUnknown ? {} : { costUsd: 0 }), inputTokens: prompt.length, outputTokens: reply.length },
    });
  }

  /** Plays the two helpers. An interrupt rejects out of here, finishing whichever are still open first. */
  private async runHelpers(turn: Turn, villagerId: VillagerId): Promise<void> {
    const ids = HELPER_TITLES.map(() => `sim-helper-${this.nextId++}`);
    const open = new Set<string>();
    this.emit({ type: 'status', villagerId, kind: 'tool', text: `Delegating: ${HELPER_TITLES[0].title}` });
    try {
      for (const step of HELPER_STEPS) {
        if (step.waitMs > 0) await this.wait(turn, step.waitMs);
        const subagentId = ids[step.helper] as string;
        if (step.text === 'start') {
          open.add(subagentId);
          this.emit({ type: 'subagent-started', villagerId, subagentId, ...HELPER_TITLES[step.helper] });
        } else if (step.text === 'finish') {
          open.delete(subagentId);
          this.emit({ type: 'subagent-finished', villagerId, subagentId });
        } else {
          this.emit({ type: 'subagent-activity', villagerId, subagentId, text: step.text });
        }
      }
    } finally {
      for (const subagentId of open) this.emit({ type: 'subagent-finished', villagerId, subagentId });
    }
  }

  private requestFor(prompt: string): PermissionRequest {
    const id = `sim-permission-${this.nextId++}`;
    if (/\b(delete|remove)\b/i.test(prompt)) {
      return { id, toolName: 'Bash', summary: 'Delete: old-notes.txt', detail: 'rm old-notes.txt', risk: 'risky' };
    }
    if (/\bwrite\b/i.test(prompt)) {
      return { id, toolName: 'Write', summary: 'Write: notes.md', detail: 'notes.md\n+ # Notes\n+ Written by the simulated villager.', risk: 'risky' };
    }
    return { id, toolName: 'Bash', summary: 'Run: npm test', detail: 'npm test', risk: 'risky' };
  }

  private askUser(turn: Turn, request: PermissionRequest): Promise<PermissionDecision> {
    return new Promise<PermissionDecision>((resolve, reject) => {
      const cancel = (): void => reject(new Interrupted());
      turn.cancels.add(cancel);
      turn.pending = {
        request,
        resolve: (decision) => {
          turn.cancels.delete(cancel);
          turn.pending = undefined;
          resolve(decision);
        },
      };
    });
  }

  private async stream(turn: Turn, villagerId: VillagerId, text: string): Promise<void> {
    for (let i = 0; i < text.length; i += 6) {
      this.emit({ type: 'text-delta', villagerId, text: text.slice(i, i + 6) });
      await this.wait(turn, 45);
    }
  }

  private wait(turn: Turn, ms: number): Promise<void> {
    if (turn.interrupted) {
      return Promise.reject(new Interrupted());
    }
    return new Promise<void>((resolve, reject) => {
      const stopTimer = this.timer.after(ms, () => {
        turn.cancels.delete(cancel);
        resolve();
      });
      const cancel = (): void => {
        stopTimer();
        reject(new Interrupted());
      };
      turn.cancels.add(cancel);
    });
  }
}

function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}
