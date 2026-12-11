import * as path from 'node:path';
import { query as sdkQuery, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentProvider, AgentSession, OpenSessionParams } from '../provider.js';
import { ClaudeSession } from './claude-session.js';

export { permissionModeFor, SESSION_RETENTION_DAYS } from './claude-query-options.js';
export { looksLikeAuthFailure } from './claude-errors.js';

/** The part of the SDK's `Query` this provider uses. The real `query` satisfies it. */
export interface QueryHandle extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
  close(): void;
}

/** Starts a streaming query and lets tests substitute a scripted process. */
export type QueryFunction = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

/** Configures isolated Claude programs for the village. */
export interface ClaudeProviderOptions {
  /** App-owned directory; Claude Code's config lives in `<dataDir>/claude-config`. */
  readonly dataDir: string;
  /** Called for every turn and never cached, so removing the key takes effect at once. */
  readonly getApiKey: () => Promise<string | undefined>;
  /** Injected so tests can feed scripted SDK messages. Defaults to the SDK's `query`. */
  readonly query?: QueryFunction;
  /** The environment the child's is derived from. Defaults to `process.env`. */
  readonly parentEnv?: Readonly<Record<string, string | undefined>>;
  /** The Claude Code executable to start. Undefined lets the SDK find its bundled one. */
  readonly executablePath?: string;
  /** Extra options merged last, for diagnostics only (for example a debug file). */
  readonly extraOptions?: Partial<Options>;
  /** The host sampler reads these ids for as long as the children live. */
  readonly processIds?: Set<number>;
}

/** Session ids Claude Code issues are UUIDs; anything else (a simulated id) starts fresh. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Opens a resumable Claude Code conversation for a villager. */
export class ClaudeAgentProvider implements AgentProvider {
  readonly id = 'claude' as const;

  constructor(private readonly options: ClaudeProviderOptions) {}

  async openSession(params: OpenSessionParams): Promise<AgentSession> {
    const resume =
      params.resumeSessionId !== undefined && UUID_PATTERN.test(params.resumeSessionId) ? params.resumeSessionId : undefined;
    return new ClaudeSession({
      profile: params.profile,
      resumeSessionId: resume,
      emit: params.emit,
      permissions: params.permissions,
      getApiKey: this.options.getApiKey,
      query: this.options.query ?? sdkQuery,
      parentEnv: this.options.parentEnv ?? process.env,
      configDir: path.join(this.options.dataDir, 'claude-config'),
      executablePath: this.options.executablePath,
      extraOptions: this.options.extraOptions ?? {},
      library: params.library,
      onProcessIdle: params.onProcessIdle,
      processIds: this.options.processIds,
    });
  }
}
