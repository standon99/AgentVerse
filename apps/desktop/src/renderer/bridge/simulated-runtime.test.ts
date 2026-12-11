import { describe, expect, it } from 'vitest';
import { USER_MESSAGE_LABEL, type AgentEvent, type VillagerProfile } from '@agentverse/protocol';
import { VillageController } from '../../core/village-controller.js';
import { InMemoryVillageStore } from '../../core/village-store.js';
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

  it('answers the user\'s own text, not the shared notes in front of it, and never asks permission for a note\'s words', async () => {
    const note = 'Context shared by Mia (from their conversation "Clean up"):\nUser: delete the old notes\nMia: I will run the tests and delegate the rest.';
    const events = await runTurn(`${note}\n\n${USER_MESSAGE_LABEL}\nSay hello`);
    expect(events.some((e) => e.type === 'permission-request' || e.type.startsWith('subagent-'))).toBe(false);
    const reply = events.find((e) => e.type === 'message');
    expect(reply).toMatchObject({ type: 'message', text: expect.stringContaining('You asked: "Say hello"') });
  });

  it('receives the composed prompt from the controller while the journal shows only what the user typed', async () => {
    class Spying extends SimulatedAgentRuntime {
      readonly seen: string[] = [];
      override async sendPrompt(villager: VillagerProfile, prompt: string): Promise<void> {
        this.seen.push(prompt);
        return super.sendPrompt(villager, prompt);
      }
    }
    const runtime = new Spying(instantTimer([]), () => false);
    let n = 0;
    const controller = new VillageController({
      store: new InMemoryVillageStore(),
      runtime,
      credentials: { status: async () => ({ anthropic: false, openai: false, encryptionAvailable: true }), save: async () => ({ anthropic: true, openai: false, encryptionAvailable: true }), clear: async () => ({ anthropic: false, openai: false, encryptionAvailable: true }) },
      workspaces: { provision: async (id) => `/w/${id}` },
      clock: { now: () => new Date('2026-12-06T10:00:00Z') },
      newId: () => `j${++n}`,
      reportError: () => {},
    });
    await controller.start({ inhabitants: () => [{ id: 'mia', name: 'Mia' }, { id: 'bram', name: 'Bram' }], adopt: () => {} });
    const finished = (id: string): Promise<void> =>
      new Promise((resolve) => {
        const stop = runtime.onEvent((event) => {
          if (event.villagerId === id && event.type === 'turn-finished') {
            stop();
            resolve();
          }
        });
      });
    const miaDone = finished('mia');
    await controller.sendPrompt('mia', 'Plan the fence');
    await miaDone;
    expect(await controller.shareContext('mia', 'bram')).toEqual({ ok: true });
    const bramDone = finished('bram');
    await controller.sendPrompt('bram', 'Say hello');
    await bramDone;

    const received = runtime.seen.at(-1) ?? '';
    expect(received).toContain('Context shared by Mia');
    expect(received).toContain('User: Plan the fence');
    expect(received.endsWith("The user's message:\nSay hello")).toBe(true);
    const bram = (await controller.getSnapshot()).villagers.find((v) => v.profile.id === 'bram');
    expect(bram?.journal.filter((e) => e.role === 'user').map((e) => e.text)).toEqual(['Say hello']);
    expect(bram?.journal.some((e) => e.text.includes('Context shared by'))).toBe(false);
    expect(bram?.journal.find((e) => e.role === 'assistant')?.text).toContain('You asked: "Say hello"');
    await controller.stop();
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
