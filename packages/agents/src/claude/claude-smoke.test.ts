import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { query as sdkQuery, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { DEFAULT_CLAUDE_MODEL, type AgentEvent } from '@agent-village/protocol';
import { AgentRuntime, defaultProtectedDirs } from '../runtime.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { ClaudeAgentProvider, type QueryFunction } from './claude-provider.js';

/**
 * Opt-in: RUN_CLAUDE_SMOKE=1 npx vitest run packages/agents/src/claude/claude-smoke.test.ts
 *
 * Runs the real SDK and the bundled Claude Code binary with a deliberately invalid key. It makes
 * one request that Anthropic's API rejects. The turn must fail with an authentication error.
 * If it succeeds, the child found other credentials (the user's own login): isolation is broken.
 */
const enabled = process.env['RUN_CLAUDE_SMOKE'] === '1';
const DUMMY_KEY = 'sk-ant-invalid-smoke-test';

describe.skipIf(!enabled)('Claude Code smoke test (real SDK, invalid key)', () => {
  it('spawns Claude Code and fails with an auth error', { timeout: 180_000 }, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'agents-smoke-'));
    const dataDir = path.join(root, 'data');
    const workspaceDir = path.join(root, 'ws');
    await mkdir(workspaceDir, { recursive: true });

    const seen: SDKMessage[] = [];
    const recording: QueryFunction = (params) => {
      const q = sdkQuery(params);
      return {
        interrupt: () => q.interrupt(),
        close: () => q.close(),
        async *[Symbol.asyncIterator]() {
          for await (const m of q) {
            seen.push(m);
            yield m;
          }
        },
      };
    };

    const home = os.homedir();
    const runtime = new AgentRuntime({
      providers: [new ClaudeAgentProvider({ dataDir, getApiKey: async () => DUMMY_KEY, query: recording })],
      policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
      protectedDirs: defaultProtectedDirs(dataDir, home),
    });
    const events: AgentEvent[] = [];
    const finished = new Promise<Extract<AgentEvent, { type: 'turn-finished' }>>((resolve) => {
      runtime.onEvent((e) => {
        events.push(e);
        if (e.type === 'turn-finished') resolve(e);
      });
    });

    const started = Date.now();
    await runtime.sendPrompt(
      {
        id: 'smoke',
        name: 'Smoke',
        providerId: 'claude',
        model: DEFAULT_CLAUDE_MODEL,
        trust: 'ask-always',
        workspaceDir,
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      },
      'Say hello.',
    );
    const done = await finished;
    const elapsedMs = Date.now() - started;
    const memory = childMemoryReport();
    await runtime.dispose();
    await rm(root, { recursive: true, force: true });

    const init = seen.find((m) => m.type === 'system' && 'subtype' in m && m.subtype === 'init');
    const report = {
      elapsedMs,
      apiKeySource: init !== undefined && 'apiKeySource' in init ? init.apiKeySource : undefined,
      claudeCodeVersion: init !== undefined && 'claude_code_version' in init ? init.claude_code_version : undefined,
      result: done.result,
      errors: events.filter((e) => e.type === 'error'),
      childMemory: memory,
    };
    console.log(`[claude-smoke] ${JSON.stringify(report, null, 2)}`);

    if (done.result.status === 'completed') {
      throw new Error('ISOLATION BROKEN: a turn with an invalid key succeeded, so Claude Code used other credentials.');
    }
    expect(done.result.status).toBe('failed');
    expect(events.some((e) => e.type === 'error' && e.code === 'auth')).toBe(true);
    if (report.apiKeySource !== undefined) expect(report.apiKeySource).toBe('ANTHROPIC_API_KEY');
  });
});

/** Resident memory of this process's children, for the report. Best effort, never fails the test. */
function childMemoryReport(): string {
  try {
    if (process.platform === 'win32') {
      return execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | ForEach-Object { "$($_.Name) pid=$($_.ProcessId) workingSetMB=$([math]::Round($_.WorkingSetSize/1MB)) privateMB=$([math]::Round($_.PrivatePageCount/1MB))" }`,
        ],
        { encoding: 'utf8' },
      ).trim();
    }
    return execFileSync('ps', ['-o', 'pid=,rss=,comm=', '--ppid', String(process.pid)], { encoding: 'utf8' }).trim();
  } catch (err) {
    return `unavailable: ${err instanceof Error ? err.message : String(err)}`;
  }
}
