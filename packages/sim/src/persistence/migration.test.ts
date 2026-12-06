import { describe, expect, it } from 'vitest';
import { World } from '../world.js';
import { readSnapshot, SNAPSHOT_VERSION } from './snapshot.js';

/** A version 1 snapshot as the first release wrote it: one-tile features, no weather, no customs. */
function asVersion1(world: World): unknown {
  const s = JSON.parse(JSON.stringify(world.snapshot())) as Record<string, unknown> & { features: Record<string, unknown>[]; theme: Record<string, unknown> };
  const { weather: _w, customKinds: _c, placeableUsage: _u, ...rest } = s;
  const { weather: _tw, startingSeeds: _ts, ...theme } = s.theme;
  return {
    ...rest,
    version: 1,
    theme,
    features: s.features.map(({ w: _fw, h: _fh, ...f }) => f),
  };
}

describe('snapshot version 1 to 2', () => {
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
    // It carries on and can be saved again, now as version 2.
    expect(restored.snapshot().version).toBe(2);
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
