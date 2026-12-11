import { describe, expect, it } from 'vitest';
import { World } from '../world.js';
import { readSnapshot, SNAPSHOT_VERSION } from './snapshot.js';

/** A version 1 snapshot as the first release wrote it: one-tile features, no weather, no customs. */
function asVersion1(world: World): unknown {
  const s = JSON.parse(JSON.stringify(world.snapshot())) as Record<string, unknown> & { features: Record<string, unknown>[]; theme: Record<string, unknown> };
  const { weather: _w, customKinds: _c, placeableUsage: _u, animals: _a, stock: _s, rockTarget: _r, ...rest } = s;
  const { weather: _tw, ...theme } = s.theme;
  const { regrowAfterMs: _rg, ...rocks } = s.theme['rocks'] as Record<string, unknown>;
  return {
    ...rest,
    version: 1,
    theme: { ...theme, rocks },
    features: s.features.map(({ w: _fw, h: _fh, ...f }) => f),
  };
}

describe('snapshot version 1 to 2 (and on to the current version)', () => {
  it('reads a version 1 world: features become 1 by 1, the sky starts clear, the theme gains defaults', () => {
    const world = World.generate({ seed: 8, villagerCount: 4 });
    world.step(60_000);
    const v1 = asVersion1(world);
    const s = readSnapshot(v1);
    expect(s.version).toBe(SNAPSHOT_VERSION);
    expect(s.features.every((f) => f.w === 1 && f.h === 1)).toBe(true);
    expect(s.weather.kind).toBe('clear');
    expect(s.customKinds).toEqual([]);
    expect(s.theme.weather).toBeDefined();
    const restored = World.restore(v1);
    expect(restored.features().length).toBe(world.features().length);
    restored.step(10 * 60_000);
    // It carries on and can be saved again, now as the current version.
    expect(restored.snapshot().version).toBe(SNAPSHOT_VERSION);
    expect(s.animals).toEqual([]);
    expect(World.restore(JSON.parse(JSON.stringify(restored.snapshot()))).features().length).toBe(restored.features().length);
  });

  it('moves a villager saved standing in water (v1 let them wade) onto dry land', () => {
    const world = World.generate({ seed: 3, villagerCount: 2 });
    let wet: { x: number; y: number } | undefined;
    for (let y = 1; y < world.map.height - 1 && !wet; y++) for (let x = 1; x < world.map.width - 1 && !wet; x++) if (world.map.waterAt(x, y) === 1 && !world.map.featureAt(x, y)) wet = { x, y };
    if (!wet) throw new Error('seed 3 has a stream');
    const v1 = asVersion1(world) as { villagers: Record<string, unknown>[] };
    const restored = World.restore({ ...v1, villagers: v1.villagers.map((v, i) => (i === 0 ? { ...v, x: wet?.x, y: wet?.y } : v)) });
    restored.step(100);
    const v = restored.villagers()[0];
    expect(restored.map.waterAt(v?.x ?? 0, v?.y ?? 0)).toBe(0);
  });
});

/** A version 2 snapshot as the previous release wrote it: no animals, no storehouse stock, no rock count. */
function asVersion2(world: World): Record<string, unknown> {
  const s = JSON.parse(JSON.stringify(world.snapshot())) as Record<string, unknown> & { theme: { rocks: Record<string, unknown> } };
  const { animals: _a, stock: _s, rockTarget: _r, ...rest } = s;
  const { regrowAfterMs: _rg, ...rocks } = s.theme.rocks;
  return { ...rest, version: 2, theme: { ...s.theme, rocks } };
}

describe('snapshot version 2 to 3', () => {
  it('reads a version 2 world: no animals, empty storehouses, a rock count from what stands, the regrowth delay filled in', () => {
    const world = World.generate({ mode: 'creative', seed: 12, villagerCount: 5 });
    world.step(2 * 60_000);
    const v2 = asVersion2(world);
    const s = readSnapshot(v2);
    expect(s.version).toBe(3);
    expect(SNAPSHOT_VERSION).toBe(3);
    expect(s.animals).toEqual([]);
    expect(s.stock).toEqual({});
    expect(s.theme.rocks.regrowAfterMs).toBe(40 * 60_000);
    const standing = world.features().filter((f) => f.kind === 'rock' || f.kind === 'pebbles').length;
    expect(s.rockTarget).toBe(standing);
    const restored = World.restore(v2);
    expect(restored.animals()).toEqual([]);
    expect(restored.features().length).toBe(world.features().length);
    // It carries on, takes animals and a storehouse, and saves and loads again as version 3.
    const anchor = restored.villagers()[0]?.id ?? '';
    expect(restored.place({ placeable: 'sheep', near: anchor, source: 'user' })).toMatchObject({ accepted: true });
    restored.step(5 * 60_000);
    const again = World.restore(JSON.parse(JSON.stringify(restored.snapshot())));
    expect(again.animals()).toEqual(restored.animals());
    expect(again.snapshot().version).toBe(3);
  });

  it('a version 2 world continues exactly as the same world would have: nothing it did before changes', () => {
    const a = World.generate({ mode: 'creative', seed: 12, villagerCount: 5 });
    a.step(3 * 60_000);
    const b = World.restore(asVersion2(a));
    a.step(5 * 60_000);
    b.step(5 * 60_000);
    expect(JSON.stringify(b.features())).toBe(JSON.stringify(a.features()));
    expect(JSON.stringify(b.villagers())).toBe(JSON.stringify(a.villagers()));
  });

  it('loads a version 3 fixture identically as Windows and macOS JSON', () => {
    const town = World.generate({ seed: 'portable', width: 64, height: 40, mode: 'creative' });
    expect(town.place({ placeable: 'hut', near: town.villagers()[0]!.id, source: 'user' }).accepted).toBe(true);
    const windows = JSON.stringify(town.snapshot());
    const mac = JSON.stringify(town.snapshot(), null, 2) + '\n';
    expect(windows).not.toMatch(/[\\\r\n]/);
    const restored = World.restore(JSON.parse(windows)).snapshot();
    expect(restored.version).toBe(3);
    expect(restored).toEqual(World.restore(JSON.parse(mac)).snapshot());
    expect(restored.features).toEqual(town.snapshot().features);
  });

  it('refuses a version it does not know', () => {
    const s = JSON.parse(JSON.stringify(World.generate({ mode: 'creative', seed: 1, villagerCount: 2 }).snapshot())) as Record<string, unknown>;
    expect(() => readSnapshot({ ...s, version: 4 })).toThrow(/versions 1 to 3/);
  });
});
