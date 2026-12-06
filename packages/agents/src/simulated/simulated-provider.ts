import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { AgentEvent, PermissionDecision, PermissionRequestId, VillagerId } from '@agent-village/protocol';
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
}

class SimulatedSession implements AgentSession {
  private announced = false;
  private interrupted = false;
  private running = false;
  /** The turn in progress, so close() can wait for it to wind down. */
  private current: Promise<void> = Promise.resolve();

  constructor(private readonly deps: SimulatedSessionDeps) {}

  runTurn(prompt: string): Promise<void> {
    this.current = this.turn(prompt);
    return this.current;
  }

  private async turn(prompt: string): Promise<void> {
    const { villagerId, emit, delay, transcript } = this.deps;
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

      const reply = this.compose(prompt) + outcome;
      for (const chunk of reply.match(/\S+\s*/g) ?? []) {
        if (this.interrupted) return this.finish('interrupted');
        emit({ type: 'text-delta', villagerId, text: chunk });
        await delay(this.deps.wordDelayMs);
      }
      emit({ type: 'message', villagerId, text: reply });
      transcript.exchanges.push({ prompt, reply, at: new Date().toISOString() });
      await this.deps.store.save(transcript);
      return this.finish('completed', prompt, reply);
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

  private finish(status: 'completed' | 'interrupted' | 'failed', prompt?: string, reply?: string, errorMessage?: string): void {
    this.running = false;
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
