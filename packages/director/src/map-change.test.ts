import { expect, it } from 'vitest';
import { World } from '@agentverse/sim';
import { Director } from './director.js';
import type { DirectorModel, PlanRequest, PlanResult } from './model/director-model.js';
import { ManualTime } from './time.js';

it('keeps instructions, ignores the old plan and plans against the replacement map', async () => {
  const original = World.generate({ seed: 'Original', mode: 'creative' });
  const target = World.generate({ seed: 'Replacement', mode: 'creative' });
  const time = new ManualTime(0);
  const requests: PlanRequest[] = [];
  let complete: (result: PlanResult) => void = () => undefined;
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const model: DirectorModel = {
    label: 'test',
    priceKey: 'local',
    plan(request) {
      requests.push(request);
      if (requests.length === 1) return new Promise((resolve) => { complete = resolve; });
      return Promise.resolve({ ok: true, calls: 1, usage, plan: { intents: [], placements: [], note: '', completed: [] } });
    },
  };
  const director = new Director({ world: original, model, clock: time, scheduler: time });
  director.instruct('Build a hut');
  director.play();
  time.advance(0);
  expect(requests).toHaveLength(1);
  const replacement = original.takeMap(target.snapshotMap());
  const villagers = replacement.villagers();
  const anchor = villagers[0]!.id;
  complete({
    ok: true, calls: 1, usage,
    plan: { intents: [], placements: [{ place: 'hut', near: anchor }], note: '', completed: ['i1'] },
  });
  await director.settle();
  time.advance(60_000);
  await director.settle();
  expect(original.features().some(({ kind }) => kind === 'hut')).toBe(false);
  expect(replacement.features().some(({ kind }) => kind === 'hut')).toBe(false);
  expect(director.instructions().map(({ text }) => text)).toEqual(['Build a hut']);
  expect(requests.length).toBeGreaterThan(1);
  expect(requests.at(-1)?.situation.villagers.map(({ x, y }) => ({ x, y })))
    .toEqual(villagers.map(({ x, y }) => ({ x, y })));
  director.dispose();
});
