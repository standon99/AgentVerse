import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';

const changes = (seed: number | string): string[] => {
  // No scripted life: only the sky is under test, and it keeps the run quick.
  const world = World.generate({ seed, villagerCount: 1, autonomy: { enabled: false } });
  const seen: string[] = [];
  world.on((e) => {
    if (e.type === 'weatherChanged') seen.push(`${e.timeMs}:${e.to}`);
  });
  world.step(3 * 60 * 60_000);
  return seen;
};

describe('weather', () => {
  it('changes over simulated time from the seeded generator: same seed, same skies', () => {
    const a = changes(21);
    expect(a.length).toBeGreaterThan(5);
    expect(changes(21)).toEqual(a);
    expect(changes(22)).not.toEqual(a);
    const kinds = new Set(a.map((c) => c.split(':')[1]));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });

  it('a storm sends villagers without a user task to shelter, hut first; real work and user tasks carry on', () => {
    const world = sketchWorld({
      rows: ['..........T.', '............', '..h.........', '............', '............', '............'],
      villagers: { mia: [8, 4], otto: [6, 1], ada: [0, 5], bram: [11, 5] },
      autonomy: true,
    });
    world.submitIntent({ villagerId: 'mia', actionId: 'wander', source: 'autonomy' });
    world.submitIntent({ villagerId: 'otto', actionId: 'celebrate', source: 'user' });
    world.setVillagerBusy('ada', true, 'writing a report');
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.setWeather('storm', 10 * 60_000)).toEqual({ ok: true });
    expect(events[0]).toMatchObject({ type: 'weatherChanged', from: 'clear', to: 'storm' });
    expect(world.villager('mia')?.task?.actionId).toBe('shelter');
    expect(world.villager('otto')?.task?.actionId).toBe('celebrate');
    expect(world.villager('ada')?.task).toBeNull();
    runUntil(world, () => world.villager('mia')?.task?.phase === 'performing');
    const mia = world.villager('mia');
    // Beside the hut at 2..3,2..3, not the nearer tree.
    expect(Math.max(Math.abs((mia?.x ?? 0) - 2.5), Math.abs((mia?.y ?? 0) - 2.5))).toBeLessThanOrEqual(1.5);
    // While the storm lasts, scripted life chooses only shelter, rest, sleep or eating.
    const chosen: string[] = [];
    world.on((e) => {
      if (e.type === 'intentAccepted' && e.source === 'autonomy') chosen.push(e.actionId);
    });
    world.step(5 * 60_000);
    expect(chosen.length).toBeGreaterThan(0);
    for (const a of chosen) expect(['shelter', 'rest', 'sleep', 'eat']).toContain(a);
    expect(world.digest()).toContain('Weather: storm');
  });

  it('without a hut, villagers shelter under trees', () => {
    const world = sketchWorld({ rows: ['T.........', '..........', '..........'], villagers: { mia: [9, 2] } });
    world.setWeather('storm');
    runUntil(world, () => world.villager('mia')?.task?.phase === 'performing');
    expect(world.villager('mia')).toMatchObject({ task: { actionId: 'shelter' } });
    expect(Math.max(world.villager('mia')?.x ?? 9, world.villager('mia')?.y ?? 9)).toBeLessThanOrEqual(1);
  });

  it('rain puts campfires out and prevents new ones', () => {
    const base = sketchWorld({ rows: ['......', '......'], villagers: { mia: [1, 1] } });
    const snap = base.snapshot();
    const world = World.restore({ ...snap, villagers: snap.villagers.map((v) => ({ ...v, inventory: { wood: 6 } })) });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'campfire', source: 'user' })).toMatchObject({ accepted: true });
    world.step(2000);
    world.setWeather('rain');
    expect(world.villager('mia')?.task).toBeNull();
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'campfire', source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('rain') });
  });

  it('fog keeps wandering short and walking a little slower', () => {
    const world = sketchWorld({ rows: Array.from({ length: 20 }, () => '.'.repeat(20)), villagers: { mia: [10, 10] } });
    world.setWeather('fog', 60 * 60_000);
    for (let i = 0; i < 10; i++) {
      const before = world.villager('mia');
      world.submitIntent({ villagerId: 'mia', actionId: 'wander', source: 'user' });
      runUntil(world, () => world.villager('mia')?.task === null);
      const after = world.villager('mia');
      expect(Math.max(Math.abs((after?.x ?? 0) - (before?.x ?? 0)), Math.abs((after?.y ?? 0) - (before?.y ?? 0)))).toBeLessThanOrEqual(3);
    }
    expect(world.weather.effects.walkFactor).toBeGreaterThan(1);
  });

  it('is saved and restored', () => {
    const world = World.generate({ seed: 5, villagerCount: 2 });
    world.setWeather('rain', 123_000);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.weather).toEqual(world.weather);
    expect(world.setWeather('hail' as 'rain')).toMatchObject({ ok: false });
  });
});
