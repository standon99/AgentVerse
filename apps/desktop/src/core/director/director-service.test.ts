import { describe, expect, it } from 'vitest';
import type { DirectorView } from '@agentverse/protocol';
import { ManualTime } from '@agentverse/director';
import { World } from '@agentverse/sim';
import { InMemoryDocumentStore } from '../ports.js';
import { PreviewBrainFactory, readBrain, thinkingOffFor } from './brains.js';
import { DirectorService } from './director-service.js';

function setup(store = new InMemoryDocumentStore()) {
  const time = new ManualTime(Date.UTC(2026, 11, 6, 9));
  const service = new DirectorService({ store, brains: new PreviewBrainFactory(), now: () => time.now(), scheduler: time, reportError: () => {} });
  return { service, time, store };
}

describe('readBrain', () => {
  it('accepts the three kinds and cleans them', () => {
    expect(readBrain({ kind: 'scripted' })).toEqual({ kind: 'scripted' });
    expect(readBrain({ kind: 'cloud', model: '' })).toEqual({ kind: 'cloud', model: 'claude-haiku-5-5' });
    expect(readBrain({ kind: 'local', baseUrl: 'http://localhost:11434/v1/', model: 'qwen3.5:4b' })).toEqual({
      kind: 'local',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen3.5:4b',
    });
  });

  it('refuses unusable endpoints and names', () => {
    expect(readBrain({ kind: 'local', baseUrl: 'file:///etc/passwd', model: 'x' })).toBeUndefined();
    expect(readBrain({ kind: 'local', baseUrl: 'http://user:pw@host/v1', model: 'x' })).toBeUndefined();
    expect(readBrain({ kind: 'local', baseUrl: 'http://localhost:1234/v1', model: 'bad name; rm' })).toBeUndefined();
    expect(readBrain({ kind: 'wizard' })).toBeUndefined();
  });

  it('guesses how to switch thinking off from the server port', () => {
    expect(thinkingOffFor('http://localhost:11434/v1')).toBe('reasoning_effort');
    expect(thinkingOffFor('http://localhost:8080/v1')).toBe('chat_template_kwargs');
    expect(thinkingOffFor('http://example.org/v1')).toBe('no_think_tag');
  });
});

describe('DirectorService', () => {
  it('starts paused, plans with the scripted brain when playing, and saves its state', async () => {
    const { service, time, store } = setup();
    const world = World.generate({ seed: 3, villagerCount: 6 });
    await service.start(world);
    const views: DirectorView[] = [];
    service.onUpdate((v) => views.push(v));
    expect(service.view()).toMatchObject({ state: 'paused', playing: false, model: 'scripted', brain: { kind: 'scripted' } });

    service.command({ type: 'instruct', text: 'chop trees in the forest' });
    service.command({ type: 'play' });
    time.advance(100);
    await Promise.resolve();
    await Promise.resolve();
    const view = service.view();
    expect(view.instructions).toHaveLength(1);
    expect(view.lastPlan?.outcomes.length).toBeGreaterThan(0);
    expect(view.usage.calls).toBe(1);
    expect(views.length).toBeGreaterThan(0);

    await service.stop();
    expect(store.saved).toMatchObject({ format: 'agent-village/director-host', brain: { kind: 'scripted' } });
  });

  it('restores instructions but waits for play after a restart', async () => {
    const first = setup();
    await first.service.start(World.generate({ seed: 3, villagerCount: 4 }));
    first.service.command({ type: 'set-theme', text: 'a quiet hamlet' });
    first.service.command({ type: 'instruct', text: 'plant saplings' });
    first.service.command({ type: 'play' });
    await first.service.stop();

    const second = setup(first.store);
    await second.service.start(World.generate({ seed: 3, villagerCount: 4 }));
    expect(second.service.view()).toMatchObject({ playing: false, theme: 'a quiet hamlet', instructions: [{ text: 'plant saplings' }] });
  });

  it('saves and restores Never (off) cadence, and an old document without it still loads', async () => {
    const first = setup();
    await first.service.start(World.generate({ seed: 3, villagerCount: 4 }));
    first.service.command({ type: 'set-cadence', cadenceMs: null });
    first.service.command({ type: 'play' });
    first.service.command({ type: 'instruct', text: 'wait quietly' });
    expect(first.service.view()).toMatchObject({ state: 'off', playing: true, cadenceMs: null });
    await first.service.stop();
    expect(first.store.saved).toMatchObject({ director: { settings: { cadenceMs: null }, playing: true } });

    const second = setup(first.store);
    await second.service.start(World.generate({ seed: 3, villagerCount: 4 }));
    expect(second.service.view()).toMatchObject({ state: 'off', playing: false, cadenceMs: null, instructions: [{ text: 'wait quietly' }] });
    await second.service.stop();

    const legacy = setup();
    const raw = {
      format: 'agent-village/director-host',
      version: 1,
      brain: { kind: 'scripted' },
      director: {
        format: 'agent-village-director',
        version: 1,
        playing: false,
        theme: '',
        settings: { cadenceMs: 60_000, followUpGapMs: 10_000, maxCallsPerHour: 90, dailyTokenBudget: 1_000_000 },
        instructions: [],
        nextInstruction: 1,
        meter: {
          calls: 0,
          usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
          costUsd: 0,
          unpriced: false,
          day: '2026-12-07',
          dayTokens: 0,
          recentCalls: [],
        },
      },
    };
    await legacy.store.save(raw);
    await legacy.service.start(World.generate({ seed: 3, villagerCount: 2 }));
    expect(legacy.service.view().cadenceMs).toBe(60_000);
    expect(legacy.service.view().state).toBe('paused');
  });

  it('switches brains, and explains that the preview cannot use Claude', async () => {
    const { service, time } = setup();
    await service.start(World.generate({ seed: 3, villagerCount: 4 }));
    service.command({ type: 'set-brain', brain: { kind: 'cloud', model: 'claude-haiku-5-5' } });
    expect(service.view().brain).toEqual({ kind: 'cloud', model: 'claude-haiku-5-5' });
    service.command({ type: 'play' });
    time.advance(100);
    await Promise.resolve();
    await Promise.resolve();
    expect(service.view().lastMessage).toMatchObject({ tone: 'error', text: expect.stringMatching(/browser preview/) });
    service.command({ type: 'set-brain', brain: { kind: 'local', baseUrl: 'ftp://x', model: 'm' } });
    expect(service.view().lastMessage?.tone).toBe('error');
    expect(service.view().brain.kind).toBe('cloud');
  });
});
