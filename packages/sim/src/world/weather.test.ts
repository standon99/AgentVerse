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

  describe('holding', () => {
    const HOUR = 60 * 60_000;
    const generated = (): World => World.generate({ mode: 'creative', seed: 21, villagerCount: 1, autonomy: { enabled: false } });
    const watch = (world: World): SimEvent[] => {
      const seen: SimEvent[] = [];
      world.on((e) => seen.push(e));
      return seen;
    };
    const naturalChanges = (events: readonly SimEvent[]): number => events.filter((e) => e.type === 'weatherChanged' && e.from !== e.to).length;

    it('stops natural change over a long time, and releasing lets the weather change again from where it is', () => {
      const world = generated();
      expect(world.applyUserEdit({ type: 'holdWeather', weather: 'fog' })).toEqual({ ok: true });
      const seen = watch(world);
      world.step(12 * HOUR);
      expect(naturalChanges(seen)).toBe(0);
      expect(world.weather).toMatchObject({ kind: 'fog', held: 'fog' });
      expect(world.applyUserEdit({ type: 'releaseWeather' })).toEqual({ ok: true });
      expect(world.weather.held).toBeUndefined();
      expect(world.weather.kind).toBe('fog');
      world.step(3 * HOUR);
      expect(naturalChanges(seen), 'the sky should change again after release').toBeGreaterThan(3);
      expect(seen.filter((e) => e.type === 'weatherHoldChanged')).toMatchObject([{ held: false, kind: 'fog' }]);
    });

    it('setting a held weather emits the change the natural path emits, and everything that reacts still does', () => {
      const world = sketchWorld({ rows: ['..........T.', '............', '..h.........', '............'], villagers: { mia: [8, 3] } });
      const seen = watch(world);
      expect(world.applyUserEdit({ type: 'holdWeather', weather: 'storm' })).toEqual({ ok: true });
      expect(seen.filter((e) => e.type === 'weatherChanged' || e.type === 'weatherHoldChanged')).toMatchObject([
        { type: 'weatherChanged', from: 'clear', to: 'storm' },
        { type: 'weatherHoldChanged', held: true, kind: 'storm' },
      ]);
      expect(world.weather.effects.seekShelter).toBe(true);
      expect(world.villager('mia')?.task?.actionId).toBe('shelter');
      // Holding what is already showing changes no weather but is still a hold.
      expect(world.applyUserEdit({ type: 'holdWeather', weather: 'storm' })).toEqual({ ok: true });
      expect(world.weather.held).toBe('storm');
    });

    it('refuses an unknown weather with a reason, in a dry run too, and changes nothing', () => {
      const world = generated();
      const before = JSON.stringify(world.weather);
      const refusal = { ok: false, reason: 'unknown weather "hail"' };
      expect(world.previewUserEdit({ type: 'holdWeather', weather: 'hail' })).toEqual(refusal);
      expect(world.applyUserEdit({ type: 'holdWeather', weather: 'hail' })).toEqual(refusal);
      expect(world.applyUserEdit({ type: 'holdWeather', weather: '' })).toMatchObject({ ok: false });
      expect(JSON.stringify(world.weather)).toBe(before);
    });

    it('releasing a weather that is not held does nothing', () => {
      const world = generated();
      const seen = watch(world);
      expect(world.applyUserEdit({ type: 'releaseWeather' })).toEqual({ ok: true });
      expect(seen).toEqual([]);
    });

    it('a save and load keeps the hold, and the weather stays put afterwards', () => {
      const world = generated();
      world.applyUserEdit({ type: 'holdWeather', weather: 'rain' });
      world.step(HOUR);
      const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
      expect(restored.weather).toMatchObject({ kind: 'rain', held: 'rain' });
      const seen = watch(restored);
      restored.step(6 * HOUR);
      expect(naturalChanges(seen)).toBe(0);
      expect(restored.weather.kind).toBe('rain');
    });

    it('an old save without the field loads as not held, and a nonsense hold is ignored', () => {
      const world = generated();
      const old = JSON.parse(JSON.stringify(world.snapshot())) as { weather: Record<string, unknown> };
      expect('held' in old.weather).toBe(false);
      const restored = World.restore(old);
      expect(restored.weather.held).toBeUndefined();
      const seen = watch(restored);
      restored.step(3 * HOUR);
      expect(naturalChanges(seen)).toBeGreaterThan(3);
      const broken = World.restore({ ...old, weather: { ...old.weather, held: 'hail' } });
      expect(broken.weather.held).toBeUndefined();
    });

    it('a timed setting ends a hold and says so', () => {
      const world = generated();
      world.applyUserEdit({ type: 'holdWeather', weather: 'fog' });
      const seen = watch(world);
      expect(world.setWeather('rain', 60_000)).toEqual({ ok: true });
      expect(world.weather.held).toBeUndefined();
      expect(seen.some((e) => e.type === 'weatherHoldChanged' && !e.held)).toBe(true);
    });
  });

  it('is saved and restored', () => {
    const world = World.generate({ mode: 'creative', seed: 5, villagerCount: 2 });
    world.setWeather('rain', 123_000);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.weather).toEqual(world.weather);
    expect(world.setWeather('hail' as 'rain')).toMatchObject({ ok: false });
  });
});
