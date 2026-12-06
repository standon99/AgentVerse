import { describe, expect, it } from 'vitest';
import type { AgentEvent, VillagerProfile } from '@agent-village/protocol';
import { SimulatedAgentRuntime, type Timer } from './simulated-runtime.js';

/** Fires every wait on the next microtask, recording how long it was asked to wait. */
function instantTimer(waits: number[]): Timer {
  return {
    after(ms, callback) {
      waits.push(ms);
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) callback();
      });
      return () => {
        cancelled = true;
      };
    },
  };
}

const profile: VillagerProfile = {
  id: 'pip',
  name: 'Pip',
  providerId: 'simulated',
  model: 'none',
  trust: 'ask-risky',
  workspaceDir: '/w',
  createdAt: '2026-12-06T00:00:00.000Z',
  lastActiveAt: '2026-12-06T00:00:00.000Z',
};

async function runTurn(prompt: string, interruptAfter?: AgentEvent['type'], providerId = profile.providerId): Promise<AgentEvent[]> {
  const waits: number[] = [];
  const runtime = new SimulatedAgentRuntime(instantTimer(waits), () => false);
  const events: AgentEvent[] = [];
  const done = new Promise<void>((resolve) => {
    runtime.onEvent((event) => {
      events.push(event);
      if (event.type === interruptAfter && events.filter((e) => e.type === interruptAfter).length === 1) void runtime.interrupt('pip');
      if (event.type === 'turn-finished') resolve();
    });
  });
  await runtime.sendPrompt({ ...profile, providerId }, prompt);
  await done;
  return events;
}

describe('SimulatedAgentRuntime (browser preview)', () => {
  it('opens a delegating turn with two helpers that both run before either finishes', async () => {
    const events = await runTurn('Delegate: survey the workspace and check the tests');
    const helpers = events.filter((e) => e.type.startsWith('subagent-'));
    expect(helpers.slice(0, 1).map((e) => e.type)).toEqual(['subagent-started']);
    const types = helpers.map((e) => e.type);
    expect(types.filter((t) => t === 'subagent-started')).toHaveLength(2);
    expect(types.lastIndexOf('subagent-started')).toBeLessThan(types.indexOf('subagent-finished'));
    expect(types.filter((t) => t === 'subagent-finished')).toHaveLength(2);
    expect(events.findIndex((e) => e.type === 'subagent-started')).toBeLessThan(events.findIndex((e) => e.type === 'text-delta'));
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', result: { status: 'completed' } });
  });

  it('finishes open helpers before the turn when interrupted', async () => {
    const events = await runTurn('please delegate', 'subagent-activity');
    expect(events.filter((e) => e.type === 'subagent-finished')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', result: { status: 'interrupted' } });
  });

  it('starts no helpers for an ordinary prompt', async () => {
    const events = await runTurn('Say hello');
    expect(events.some((e) => e.type.startsWith('subagent-'))).toBe(false);
  });

  it('simulates a local reply with a preview notice and no permissions or helpers', async () => {
    const events = await runTurn('Delegate and run the tests', undefined, 'local');
    expect(events.find((event) => event.type === 'message')?.text).toContain('The browser preview cannot reach a local model server');
    expect(events.some((event) => event.type === 'permission-request' || event.type === 'subagent-started')).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', result: { status: 'completed' } });
  });
});
