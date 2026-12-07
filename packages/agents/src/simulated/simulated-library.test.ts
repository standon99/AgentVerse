import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LIBRARY_CONTEXT_PREFIX,
  LIBRARY_FENCE_CLOSE,
  LIBRARY_FENCE_OPEN,
  USER_MESSAGE_LABEL,
  type AgentEvent,
  type AgentLibraryAccess,
  type LibraryAddResult,
  type LibraryFact,
  type VillagerProfile,
} from '@agentverse/protocol';
import { AgentRuntime, defaultProtectedDirs } from '../runtime.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { SimulatedAgentProvider } from './simulated-provider.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'agents-library-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

class FakeLibrary implements AgentLibraryAccess {
  on = true;
  readonly added: string[] = [];
  enabledFor(): boolean {
    return this.on;
  }
  facts(): readonly LibraryFact[] {
    return [];
  }
  add(_villagerId: string, text: string): LibraryAddResult {
    if (this.added.includes(text)) return { status: 'duplicate' };
    this.added.push(text);
    return { status: 'added', fact: { id: 'f', text, authorId: 'v1', authorName: 'Ada', createdAt: '2026-12-07T00:00:00.000Z' } };
  }
  search(): readonly LibraryFact[] {
    return [];
  }
}

const ada = (): VillagerProfile => ({
  id: 'v1', name: 'Ada', providerId: 'simulated', model: 'none', trust: 'ask-risky',
  workspaceDir: path.join(root, 'ws'), createdAt: '2026-12-05T00:00:00.000Z', lastActiveAt: '2026-12-05T00:00:00.000Z',
});

async function reply(runtime: AgentRuntime, prompt: string): Promise<string> {
  const events: AgentEvent[] = [];
  const unsubscribe = runtime.onEvent((event) => events.push(event));
  await runtime.sendPrompt(ada(), prompt);
  while (!events.some((e) => e.type === 'turn-finished')) await new Promise((resolve) => setTimeout(resolve, 1));
  unsubscribe();
  const message = events.find((e) => e.type === 'message');
  return message?.type === 'message' ? message.text : '';
}

function makeRuntime(library: FakeLibrary): AgentRuntime {
  const home = os.homedir();
  const dataDir = path.join(root, 'data');
  return new AgentRuntime({
    providers: [new SimulatedAgentProvider({ dataDir, delay: () => Promise.resolve(), wordDelayMs: 0 })],
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
    protectedDirs: defaultProtectedDirs(dataDir, home),
    library,
  });
}

const block = (lines: readonly string[]): string =>
  `${LIBRARY_CONTEXT_PREFIX}notes.\n${LIBRARY_FENCE_OPEN}\n${lines.join('\n')}\n${LIBRARY_FENCE_CLOSE}\n\n${USER_MESSAGE_LABEL}\n`;

describe('the simulated villager and the library', () => {
  it('says how many facts it was given, and adds what the user asks it to remember', async () => {
    const library = new FakeLibrary();
    const runtime = makeRuntime(library);
    const text = await reply(runtime, `${block(['- The well is dry. (Mia, 2026-12-06)', '- Lunch is at noon. (You, 2026-12-06)'])}Please remember that the gate sticks in the rain.`);
    expect(text).toContain('I was given 2 facts from the village library.');
    expect(text).toContain('I added that to the village library.');
    expect(text).toContain('You said "Please remember that the gate sticks in the rain."');
    expect(library.added).toEqual(['the gate sticks in the rain.']);
    expect(await reply(runtime, `${block([])}Note that the gate sticks in the rain.`)).toContain('That is already in the village library.');
    await runtime.dispose();
  });

  it('neither reads nor writes while its switch is off', async () => {
    const library = new FakeLibrary();
    library.on = false;
    const runtime = makeRuntime(library);
    const text = await reply(runtime, 'remember that the bridge is out');
    expect(text).not.toContain('library');
    expect(library.added).toEqual([]);
    await runtime.dispose();
  });
});
