import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { simulatedLibraryReply, userMessageOf, type AgentEvent, type AgentLibraryAccess, type PermissionDecision, type PermissionRequestId, type VillagerId } from '@agentverse/protocol';
import type { PermissionBroker } from '../permission-broker.js';
import type { AgentProvider, AgentSession, Delay, OpenSessionParams } from '../provider.js';
import type { ToolCall } from '../trust/trust-policy.js';

/** Simulated session ids carry a prefix so no other provider mistakes them for its own. */
export const SIMULATED_SESSION_PREFIX = 'sim-';

interface Exchange {
  readonly prompt: string;
  readonly reply: string;
  readonly at: string;
}

interface Transcript {
  readonly sessionId: string;
  readonly exchanges: Exchange[];
}

/** A tool call the simulation fabricates when the prompt asks for action. */
interface ScriptedAction {
  readonly keywords: RegExp;
  readonly call: (prompt: string) => ToolCall;
  readonly done: string;
}

/** Ordered: the first match wins, so "delete" beats "write" in "write then delete". */
const SCRIPTED_ACTIONS: readonly ScriptedAction[] = [
  {
    keywords: /\b(delete|remove|clean ?up|wipe)\b/i,
    call: () => ({ toolName: 'Bash', input: { command: 'rm -rf build', description: 'Delete the build folder' } }),
    done: 'deleted the build folder',
  },
  {
    keywords: /\binstall\b/i,
    call: () => ({ toolName: 'Bash', input: { command: 'npm install --save-dev prettier', description: 'Install a package' } }),
    done: 'installed prettier',
  },
  {
    keywords: /\b(run|test|build|execute)\b/i,
    call: () => ({ toolName: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }),
    done: 'ran the tests (all green, naturally)',
  },
  {
    keywords: /\b(edit|change|update|fix)\b/i,
    call: () => ({ toolName: 'Edit', input: { file_path: 'notes.md', old_string: 'TODO', new_string: 'DONE' } }),
    done: 'edited notes.md',
  },
  {
    keywords: /\b(write|create|make|save|draft)\b/i,
    call: (prompt) => ({ toolName: 'Write', input: { file_path: 'notes.md', content: `# Notes\n\n${prompt}\n` } }),
    done: 'wrote notes.md',
  },
];

/** Prompts with these words make the simulation start helper agents (ghosts in the village). */
const DELEGATE = /\b(delegate|subagents?)\b/i;

/** The pretend helpers: a title and the tool calls each one "makes", described like real ones. */
const SIMULATED_SUBAGENTS: readonly { readonly title: string; readonly subagentType: string; readonly calls: readonly ToolCall[] }[] = [
  {
    title: 'Survey the workspace',
    subagentType: 'Explore',
    calls: [
      { toolName: 'Glob', input: { pattern: '**/*.md' } },
      { toolName: 'Read', input: { file_path: 'notes.md' } },
      { toolName: 'Grep', input: { pattern: 'TODO' } },
    ],
  },
  {
    title: 'Check the tests',
    subagentType: 'general-purpose',
    calls: [
      { toolName: 'Read', input: { file_path: 'package.json' } },
      { toolName: 'Bash', input: { command: 'npm test', description: 'Run the tests' } },
      { toolName: 'Read', input: { file_path: 'test-report.txt' } },
    ],
  },
];

/**
 * When each helper step happens, in milliseconds after the one before: the second helper starts a
 * second after the first, their calls interleave, and both finish a few seconds later.
 */
const SUBAGENT_TIMELINE: readonly { readonly waitMs: number; readonly helper: number; readonly step: 'start' | number | 'finish' }[] = [
  { waitMs: 0, helper: 0, step: 'start' },
  { waitMs: 0, helper: 0, step: 0 },
  { waitMs: 1000, helper: 1, step: 'start' },
  { waitMs: 0, helper: 1, step: 0 },
  { waitMs: 800, helper: 0, step: 1 },
  { waitMs: 700, helper: 1, step: 1 },
  { waitMs: 800, helper: 0, step: 2 },
  { waitMs: 700, helper: 1, step: 2 },
  { waitMs: 900, helper: 0, step: 'finish' },
  { waitMs: 700, helper: 1, step: 'finish' },
];

export interface SimulatedProviderOptions {
  /** Transcripts live in `<dataDir>/simulated/<sessionId>.json`. */
  readonly dataDir: string;
  readonly delay: Delay;
  /** Milliseconds between streamed words; tests pass a zero-cost delay anyway. */
  readonly wordDelayMs?: number;
  readonly newSessionId?: () => string;
}

/**
 * A scripted stand-in for a real agent: no network and no side effects beyond its own transcript.
 * Its fabricated tool calls go through the same permission broker as a real provider's, so trust
 * levels can be shown and tested without credentials.
 */
export class SimulatedAgentProvider implements AgentProvider {
  readonly id = 'simulated' as const;

  constructor(private readonly options: SimulatedProviderOptions) {}

  async openSession(params: OpenSessionParams): Promise<AgentSession> {
    const resumable =
      params.resumeSessionId !== undefined && params.resumeSessionId.startsWith(SIMULATED_SESSION_PREFIX)
        ? params.resumeSessionId
        : undefined;
    const sessionId = resumable ?? `${SIMULATED_SESSION_PREFIX}${(this.options.newSessionId ?? randomUUID)()}`;
    const store = new TranscriptFile(path.join(this.options.dataDir, 'simulated', `${sessionId}.json`));
    const transcript = (await store.load()) ?? { sessionId, exchanges: [] };
    return new SimulatedSession({
      villagerId: params.profile.id,
      transcript,
      store,
      emit: params.emit,
      permissions: params.permissions,
      delay: this.options.delay,
      wordDelayMs: this.options.wordDelayMs ?? 40,
      library: params.library,
    });
  }
}

interface SimulatedSessionDeps {
  readonly villagerId: VillagerId;
  readonly transcript: Transcript;
  readonly store: TranscriptFile;
  readonly emit: (event: AgentEvent) => void;
  readonly permissions: PermissionBroker;
  readonly delay: Delay;
  readonly wordDelayMs: number;
  readonly library: AgentLibraryAccess | undefined;
}

class SimulatedSession implements AgentSession {
  private announced = false;
  private interrupted = false;
  private running = false;
  /** The turn in progress, so close() can wait for it to wind down. */
  private current: Promise<void> = Promise.resolve();
  /** Helpers of the running turn that have not finished yet. */
  private readonly openSubagents = new Set<string>();
  private subagentCount = 0;

  constructor(private readonly deps: SimulatedSessionDeps) {}

  runTurn(prompt: string): Promise<void> {
    this.current = this.turn(prompt);
    return this.current;
  }

  private async turn(received: string): Promise<void> {
    const { villagerId, emit, delay, transcript } = this.deps;
    // Context other villagers shared may ride in front of what the user typed; the simulation answers only the latter.
    const prompt = userMessageOf(received);
    this.running = true;
    this.interrupted = false;
    emit({ type: 'turn-started', villagerId });
    try {
      if (!this.announced) {
        this.announced = true;
        emit({ type: 'session', villagerId, sessionId: transcript.sessionId });
      }
      emit({ type: 'status', villagerId, kind: 'thinking', text: `Thinking about "${snippet(prompt)}"` });
      await delay(300);
      if (this.interrupted) return this.finish('interrupted');

      let outcome = '';
      const action = SCRIPTED_ACTIONS.find((a) => a.keywords.test(prompt));
      if (action !== undefined) {
        const call = action.call(prompt);
        const judgement = this.deps.permissions.judge(call);
        emit({ type: 'status', villagerId, kind: 'tool', text: judgement.activity });
        const decision = await this.deps.permissions.authorize(call);
        if (this.interrupted) return this.finish('interrupted');
        await delay(200);
        // Pretend only: the simulation never touches the workspace.
        outcome =
          decision.behavior === 'allow'
            ? ` I ${action.done}.`
            : ` I wanted to ${judgement.summary.toLowerCase()}, but that was refused${decision.message !== undefined ? ` (${decision.message})` : ''}.`;
      }
      if (DELEGATE.test(prompt)) {
        if (!(await this.runSubagents())) return this.finish('interrupted');
        outcome += ' Two helpers surveyed the workspace and checked the tests for me.';
      }

      const reply = this.compose(prompt) + outcome + simulatedLibraryReply(received, prompt, villagerId, this.deps.library);
      for (const chunk of reply.match(/\S+\s*/g) ?? []) {
        if (this.interrupted) return this.finish('interrupted');
        emit({ type: 'text-delta', villagerId, text: chunk });
        await delay(this.deps.wordDelayMs);
      }
      emit({ type: 'message', villagerId, text: reply });
      transcript.exchanges.push({ prompt, reply, at: new Date().toISOString() });
      await this.deps.store.save(transcript);
      return this.finish('completed', received, reply);
    } catch (err) {
      emit({ type: 'error', villagerId, code: 'unknown', message: errorText(err) });
      return this.finish('failed', undefined, undefined, errorText(err));
    }
  }

  resolvePermission(requestId: PermissionRequestId, decision: PermissionDecision): boolean {
    return this.deps.permissions.resolve(requestId, decision);
  }

  async interrupt(): Promise<void> {
    if (!this.running) return;
    this.interrupted = true;
    this.deps.permissions.cancelAll('The turn was interrupted.');
  }

  async close(): Promise<void> {
    await this.interrupt();
    await this.current;
  }

  private compose(prompt: string): string {
    const previous = this.deps.transcript.exchanges.at(-1);
    const count = this.deps.transcript.exchanges.length + 1;
    const memory =
      previous === undefined
        ? 'This is our first exchange.'
        : `This is exchange number ${count}; last time you said "${snippet(previous.prompt)}".`;
    return `(Simulated villager) You said "${snippet(prompt)}". ${memory}`;
  }

  /** Plays the helper timeline. Returns false when the turn was interrupted part-way. */
  private async runSubagents(): Promise<boolean> {
    const { villagerId, emit, delay, permissions } = this.deps;
    const ids = SIMULATED_SUBAGENTS.map(() => `sim-helper-${++this.subagentCount}`);
    for (const { waitMs, helper, step } of SUBAGENT_TIMELINE) {
      if (waitMs > 0) await delay(waitMs);
      if (this.interrupted) return false;
      const script = SIMULATED_SUBAGENTS[helper];
      const subagentId = ids[helper];
      if (script === undefined || subagentId === undefined) continue;
      if (step === 'start') {
        this.openSubagents.add(subagentId);
        emit({ type: 'subagent-started', villagerId, subagentId, title: script.title, subagentType: script.subagentType });
      } else if (step === 'finish') {
        this.openSubagents.delete(subagentId);
        emit({ type: 'subagent-finished', villagerId, subagentId });
      } else {
        const call = script.calls[step];
        if (call !== undefined) emit({ type: 'subagent-activity', villagerId, subagentId, text: permissions.judge(call).activity });
      }
    }
    return true;
  }

  private finish(status: 'completed' | 'interrupted' | 'failed', prompt?: string, reply?: string, errorMessage?: string): void {
    this.running = false;
    for (const subagentId of this.openSubagents) {
      this.deps.emit({ type: 'subagent-finished', villagerId: this.deps.villagerId, subagentId });
    }
    this.openSubagents.clear();
    this.deps.emit({
      type: 'turn-finished',
      villagerId: this.deps.villagerId,
      result: {
        status,
        costUsd: 0,
        inputTokens: prompt !== undefined ? estimateTokens(prompt) + 120 : 0,
        outputTokens: reply !== undefined ? estimateTokens(reply) : 0,
        ...(errorMessage !== undefined ? { errorMessage } : {}),
      },
    });
  }
}

/** Saves a transcript atomically: write a temporary file, then rename over the old one. */
class TranscriptFile {
  constructor(private readonly file: string) {}

  async load(): Promise<Transcript | undefined> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      return isTranscript(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  async save(transcript: Transcript): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    await writeFile(temp, JSON.stringify(transcript, null, 2), 'utf8');
    await rename(temp, this.file);
  }
}

function isTranscript(value: unknown): value is Transcript {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { sessionId?: unknown; exchanges?: unknown };
  return typeof v.sessionId === 'string' && Array.isArray(v.exchanges);
}

function snippet(s: string): string {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

function estimateTokens(s: string): number {
  return Math.ceil(s.length / 4);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
