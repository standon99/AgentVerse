import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentEventListener, AppSnapshot, VillageBridge, VillagerView } from '@agentverse/protocol';
import { VillageState } from './village-state.js';

const ID = 'v1';
const AT = '2026-12-05T10:00:00.000Z';

function view(journal: VillagerView['journal'] = []): VillagerView {
  return {
    profile: { id: ID, name: 'Pip', providerId: 'simulated', model: 'm', trust: 'ask-risky', workspaceDir: '/w', createdAt: AT, lastActiveAt: AT },
    activity: 'working',
    journal,
  };
}

function snapshot(journal: VillagerView['journal'] = []): AppSnapshot {
  return { villagers: [view(journal)], credentials: { anthropic: false, openai: false, encryptionAvailable: true } };
}

/** Only the two push channels matter to VillageState; the rest are never called. */
class FakeBridge implements Pick<VillageBridge, 'getSnapshot' | 'onAgentEvent' | 'onSnapshot'> {
  private eventListener: AgentEventListener | undefined;
  private snapshotListener: ((snapshot: AppSnapshot) => void) | undefined;

  async getSnapshot(): Promise<AppSnapshot> {
    return snapshot();
  }
  onAgentEvent(listener: AgentEventListener): () => void {
    this.eventListener = listener;
    return () => undefined;
  }
  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void {
    this.snapshotListener = listener;
    return () => undefined;
  }
  event(event: AgentEvent): void {
    this.eventListener?.(event);
  }
  push(next: AppSnapshot): void {
    this.snapshotListener?.(next);
  }
}

async function connected(): Promise<{ bridge: FakeBridge; state: VillageState }> {
  const bridge = new FakeBridge();
  const state = new VillageState(bridge as unknown as VillageBridge);
  await state.connect();
  return { bridge, state };
}

describe('VillageState live speech', () => {
  it('keeps only the latest status line', async () => {
    const { bridge, state } = await connected();
    bridge.event({ type: 'turn-started', villagerId: ID });
    bridge.event({ type: 'status', villagerId: ID, kind: 'thinking', text: 'Planning' });
    bridge.event({ type: 'status', villagerId: ID, kind: 'tool', text: 'Reading files' });
    expect(state.speechOf(ID).status).toBe('Reading files');
    expect(state.bubbleLine(ID)).toBe('Reading files');
  });

  it('keeps a finished reply visible until the snapshot that journals it arrives', async () => {
    const { bridge, state } = await connected();
    bridge.event({ type: 'status', villagerId: ID, kind: 'tool', text: 'Reading files' });
    bridge.event({ type: 'text-delta', villagerId: ID, text: 'All ' });
    bridge.event({ type: 'text-delta', villagerId: ID, text: 'done.' });
    bridge.event({ type: 'message', villagerId: ID, text: 'All done.' });
    expect(state.speechOf(ID).streaming).toBe('All done.');
    expect(state.speechOf(ID).status).toBeUndefined();

    bridge.push(snapshot([{ id: 'e1', at: AT, role: 'assistant', text: 'All done.' }]));
    expect(state.speechOf(ID).streaming).toBe('');
    // The passive bubble can still show the last thing said.
    expect(state.bubbleLine(ID)).toBe('All done.');
  });

  it('starts the next message fresh when deltas follow a finished one', async () => {
    const { bridge, state } = await connected();
    bridge.event({ type: 'text-delta', villagerId: ID, text: 'First.' });
    bridge.event({ type: 'message', villagerId: ID, text: 'First.' });
    bridge.event({ type: 'text-delta', villagerId: ID, text: 'Second' });
    expect(state.speechOf(ID).streaming).toBe('Second');
  });

  it('clears everything when the turn ends, including text cut off by an interrupt', async () => {
    const { bridge, state } = await connected();
    bridge.event({ type: 'status', villagerId: ID, kind: 'tool', text: 'Reading files' });
    bridge.event({ type: 'text-delta', villagerId: ID, text: 'Half a sent' });
    bridge.event({ type: 'turn-finished', villagerId: ID, result: { status: 'interrupted' } });
    expect(state.speechOf(ID)).toEqual({ status: undefined, streaming: '', headline: undefined });
  });
});
