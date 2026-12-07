import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HookCallback, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, AgentLibraryAccess, LibraryAddResult, LibraryFact, VillagerProfile } from '@agentverse/protocol';
import { AgentRuntime, defaultProtectedDirs } from '../runtime.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { AsyncQueue } from './async-queue.js';
import { ClaudeAgentProvider, type QueryFunction, type QueryHandle } from './claude-provider.js';
import { LIBRARY_ADD_TOOL, LIBRARY_SEARCH_TOOL, LIBRARY_SERVER, LIBRARY_SYSTEM_PROMPT, libraryToolDefinitions } from './library-tools.js';

const SESSION = '5b3f2c1a-8d4e-4f6b-9a7c-2e1d0f9b8a6c';
const sdk = (m: Record<string, unknown>): SDKMessage => ({ session_id: SESSION, uuid: 'u', ...m }) as unknown as SDKMessage;
const finishTurn = (q: FakeQuery): void =>
  q.emit(
    sdk({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: LIBRARY_ADD_TOOL, input: { text: 'x' } }] } }),
    sdk({ type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0, usage: {}, errors: [] }),
  );

/** Records the options the provider started Claude Code with, and finishes each turn at once. */
class FakeQuery implements QueryHandle {
  private readonly out = new AsyncQueue<SDKMessage>();
  constructor(readonly options: Options, prompt: AsyncIterable<SDKUserMessage>) {
    void (async () => {
      for await (const _message of prompt) finishTurn(this);
    })();
  }
  emit(...messages: SDKMessage[]): void {
    for (const m of messages) if (!this.out.isEnded) this.out.push(m);
  }
  async interrupt(): Promise<void> {}
  close(): void {
    this.out.end();
  }
  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.out[Symbol.asyncIterator]();
  }
}

/** A library with a switch the test flips, recording what was added. */
class FakeLibrary implements AgentLibraryAccess {
  on = true;
  readonly added: string[] = [];
  private readonly stored: LibraryFact[] = [{ id: 'f1', text: 'The well is dry.', authorId: 'mia', authorName: 'Mia', createdAt: '2026-12-06T10:00:00.000Z' }];
  enabledFor(): boolean {
    return this.on;
  }
  facts(): readonly LibraryFact[] {
    return this.stored;
  }
  add(_villagerId: string, text: string): LibraryAddResult {
    if (text.length > 400) return { status: 'refused', reason: 'The library is full of longer notes; shorten it.' };
    if (this.added.includes(text) || text === 'The well is dry.') return { status: 'duplicate' };
    this.added.push(text);
    return { status: 'added', fact: { id: 'f2', text, authorId: 'v1', authorName: 'Ada', createdAt: '2026-12-07T10:00:00.000Z' } };
  }
  search(query: string): readonly LibraryFact[] {
    return this.stored.filter((fact) => fact.text.toLowerCase().includes(query.toLowerCase()));
  }
}

function harness(library: FakeLibrary) {
  const queries: FakeQuery[] = [];
  const events: AgentEvent[] = [];
  const query: QueryFunction = ({ prompt, options }) => {
    const q = new FakeQuery(options, prompt);
    queries.push(q);
    return q;
  };
  const home = os.homedir();
  const dataDir = path.join(os.tmpdir(), 'agents-library-test-data');
  const runtime = new AgentRuntime({
    providers: [new ClaudeAgentProvider({ dataDir, getApiKey: async () => 'sk-ant-invalid-test', query, parentEnv: { PATH: '/bin' } })],
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
    protectedDirs: defaultProtectedDirs(dataDir, home),
    library,
  });
  runtime.onEvent((event) => events.push(event));
  const turn = async (profile: VillagerProfile, prompt: string): Promise<void> => {
    const before = events.filter((e) => e.type === 'turn-finished').length;
    await runtime.sendPrompt(profile, prompt);
    while (events.filter((e) => e.type === 'turn-finished').length === before) await new Promise((resolve) => setTimeout(resolve, 1));
  };
  return { runtime, queries, events, turn };
}

const ada: VillagerProfile = {
  id: 'v1', name: 'Ada', providerId: 'claude', model: 'claude-opus-5-5', trust: 'ask-always',
  workspaceDir: path.join(os.tmpdir(), 'agents-library-test-ws'), createdAt: '2026-12-05T00:00:00.000Z', lastActiveAt: '2026-12-05T00:00:00.000Z',
};

describe('the Claude library tools', () => {
  it('are offered through an in-process MCP server, allowed without asking, only while the switch is on', async () => {
    const library = new FakeLibrary();
    const h = harness(library);
    await h.turn(ada, 'hello');
    const options = h.queries[0]!.options;
    expect(Object.keys(options.mcpServers ?? {})).toEqual([LIBRARY_SERVER]);
    expect(options.mcpServers?.[LIBRARY_SERVER]).toMatchObject({ type: 'sdk', name: LIBRARY_SERVER });
    expect(options.allowedTools).toEqual([LIBRARY_ADD_TOOL, LIBRARY_SEARCH_TOOL]);
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: LIBRARY_SYSTEM_PROMPT });
    expect(LIBRARY_SYSTEM_PROMPT.split('. ').length).toBe(2);
    expect(h.events.filter((e) => e.type === 'status').map((e) => e.type === 'status' && e.text)).toContain('Writing in the village library');

    // Even at "ask always", the hook allows them and no question reaches the user.
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0] as HookCallback;
    const signal = new AbortController().signal;
    const out = await hook({ hook_event_name: 'PreToolUse', tool_name: LIBRARY_ADD_TOOL, tool_input: { text: 'x' }, tool_use_id: 't9', session_id: SESSION, transcript_path: '', cwd: '' }, 't9', { signal });
    expect(out).toMatchObject({ hookSpecificOutput: { permissionDecision: 'allow' } });
    const other = await hook({ hook_event_name: 'PreToolUse', tool_name: 'mcp__elsewhere__tool', tool_input: {}, tool_use_id: 't8', session_id: SESSION, transcript_path: '', cwd: '' }, 't8', { signal });
    expect(other).not.toMatchObject({ hookSpecificOutput: { permissionDecision: 'allow' } });
    expect(h.events.some((e) => e.type === 'permission-request')).toBe(false);

    // Off means off: the next turn starts Claude Code again without the tools.
    library.on = false;
    await h.turn(ada, 'again');
    expect(h.queries).toHaveLength(2);
    const off = h.queries[1]!.options;
    expect(off.mcpServers).toBeUndefined();
    expect(off.allowedTools).toBeUndefined();
    expect(off.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    await h.runtime.dispose();
  });

  it('are not offered at all without a library', async () => {
    const library = new FakeLibrary();
    library.on = false;
    const h = harness(library);
    await h.turn(ada, 'hello');
    expect(h.queries[0]!.options.mcpServers).toBeUndefined();
    await h.runtime.dispose();
  });

  it('answer adds and searches in short plain sentences, and refuse once the switch is off', async () => {
    const library = new FakeLibrary();
    const [add, search] = libraryToolDefinitions(library, 'v1');
    const text = async (result: Promise<{ content: unknown[] }>): Promise<string> => ((await result).content[0] as { text: string }).text;
    expect(add?.name).toBe('library_add_fact');
    expect(search?.name).toBe('library_search');
    expect(await text(add!.handler({ text: 'Bram prefers tabs.' }, {}))).toBe('Added.');
    expect(library.added).toEqual(['Bram prefers tabs.']);
    expect(await text(add!.handler({ text: 'Bram prefers tabs.' }, {}))).toBe('Already in the library.');
    expect(await text(add!.handler({ text: 'x'.repeat(401) }, {}))).toBe('The library is full of longer notes; shorten it.');
    expect(await text(search!.handler({ query: 'well' }, {}))).toBe('- The well is dry. (Mia, 2026-12-06)');
    expect(await text(search!.handler({ query: 'castle' }, {}))).toBe('No facts in the library match.');
    library.on = false;
    expect(await text(add!.handler({ text: 'Sneaky.' }, {}))).toBe('The library is not available to you now.');
    expect(library.added).toEqual(['Bram prefers tabs.']);
  });
});
