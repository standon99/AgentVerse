import { describe, expect, it } from 'vitest';
import { World } from '../world.js';
import { readMapData } from './map-data.js';
import { sketchWorld } from '../testing/sketch-world.js';

describe('portable maps', () => {
  it('round trips the whole place while keeping the receiving villagers and ending their tasks', () => {
    const destination = World.generate({ seed: 3, villagerCount: 4, autonomy: { enabled: false } });
    const source = World.generate({ seed: 7, villagerCount: 2, mode: 'creative' });
    const target = source.villagers()[0]!;
    expect(source.place({ placeable: 'sheep', near: target.id, source: 'user' }).accepted).toBe(true);
    expect(source.place({ placeable: 'hut', near: target.id, source: 'user' }).accepted).toBe(true);
    source.step(1234);
    const map = source.snapshotMap();
    const villagers = destination.villagers();
    const id = villagers[0]!.id;
    expect(destination.submitIntent({
      villagerId: id, actionId: 'go_to', target: { type: 'tile', x: villagers[1]!.x, y: villagers[1]!.y }, source: 'user',
    }).accepted).toBe(true);
    const events: string[] = [];
    destination.on((event) => events.push(event.type));
    const replaced = destination.takeMap(readMapData(JSON.parse(JSON.stringify(map))));
    expect(replaced.snapshotMap()).toEqual(map);
    expect(replaced.villagers().map(({ id, name }) => ({ id, name })))
      .toEqual(villagers.map(({ id, name }) => ({ id, name })));
    const positions = new Set<string>();
    for (const villager of replaced.villagers()) {
      expect(villager.task).toBeNull();
      expect(replaced.map.waterAt(villager.x, villager.y)).toBe(0);
      expect(replaced.map.featureAt(villager.x, villager.y)).toBeUndefined();
      positions.add(`${villager.x},${villager.y}`);
    }
    expect(positions.size).toBe(villagers.length);
    expect(events.at(-1)).toBe('mapChanged');
    expect(destination.villager(id)?.task).toBeNull();
  });

  it('wipes made ground, buildings, placed objects, sites and stored stock while keeping nature and animals', () => {
    const source = sketchWorld({ rows: [
      '.............', '.............', '.............', '.............', 'T............',
      '.............', '.............', '.............', '.............', '.............',
    ], villagers: { mia: [1, 1] } });
    expect(source.place({ placeable: 'hut', at: { x: 2, y: 2 }, source: 'user' }).accepted).toBe(true);
    expect(source.place({ placeable: 'sheep', at: { x: 9, y: 2 }, source: 'user' }).accepted).toBe(true);
    expect(source.place({ placeable: 'lamp_post', at: { x: 4, y: 2 }, source: 'user' }).accepted).toBe(true);
    expect(source.place({ placeable: 'storehouse', at: { x: 6, y: 6 }, source: 'user' }).accepted).toBe(true);
    const snapshot = source.snapshot();
    const store = snapshot.features.find((feature) => feature.kind === 'storehouse')!;
    const palette = [...snapshot.ground.palette, 'road', 'tilled_soil'];
    const tiles = [...snapshot.ground.tiles];
    tiles[0] = palette.indexOf('road');
    tiles[1] = palette.indexOf('tilled_soil');
    const built = source.fork({
      ...snapshot, ground: { palette, tiles }, stock: { [store.id]: { wood: 4 } },
      villagers: snapshot.villagers.map((villager) => ({ ...villager, x: 2, y: 2 })),
    });
    built.setMode('survival');
    expect(built.place({ placeable: 'hut', at: { x: 9, y: 5 }, source: 'user' }).accepted).toBe(true);
    const cleared = built.prepareWipe();
    expect(cleared.features().map(({ kind }) => kind)).toEqual(['tree']);
    expect(cleared.sites()).toEqual([]);
    expect(cleared.snapshot().stock).toEqual({});
    expect(cleared.animals()).toEqual(built.animals());
    expect(cleared.map.groundAt(0, 0)).toBe('grass');
    expect(cleared.map.groundAt(1, 0)).toBe('grass');
    expect(cleared.villagers().map(({ id }) => id)).toEqual(['mia']);
    expect(cleared.map.featureAt(cleared.villagers()[0]!.x, cleared.villagers()[0]!.y)).toBeUndefined();
  });
});

describe('growing existing towns', () => {
  it.each([1, 2, 3, 7, 42])('preserves old tiles and continues edge water once for seed %i', (seed) => {
    const old = World.generate({ seed, width: 64, height: 40, mode: 'creative' });
    const raw = old.snapshot();
    const palette = [...raw.ground.palette, 'road'];
    const tiles = [...raw.ground.tiles];
    tiles[63] = palette.indexOf('road');
    const town = old.fork({ ...raw, ground: { palette, tiles }, userTiles: [63, 64, 65] });
    const grown = town.growMap();
    expect([grown.map.width, grown.map.height]).toEqual([72, 45]);
    expect(grown.snapshot().expandedFrom).toEqual({ width: 64, height: 40 });
    expect(grown.snapshot().villagers).toEqual(town.snapshot().villagers);
    expect(grown.features().filter(({ x, y }) => x < 64 && y < 40)).toEqual(town.features());
    expect(grown.snapshot().userTiles).toEqual([63, 72, 73]);
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 64; x++) {
        expect(grown.map.groundAt(x, y)).toBe(town.map.groundAt(x, y));
        expect(grown.map.waterAt(x, y)).toBe(town.map.waterAt(x, y));
      }
      if (town.map.waterAt(63, y) > 0) expect(grown.map.waterAt(71, y)).toBe(town.map.waterAt(63, y));
    }
    for (let x = 0; x < 64; x++) {
      if (town.map.waterAt(x, 39) > 0) expect(grown.map.waterAt(x, 44)).toBe(town.map.waterAt(x, 39));
    }
    expect(grown.map.groundAt(64, 0)).not.toBe('road');
    const matches = Array.from({ length: 40 }, (_, y) => y)
      .filter((y) => grown.map.groundAt(63, y) === grown.map.groundAt(64, y));
    expect(matches.length).toBeGreaterThan(20);
    expect(grown.snapshot()).toEqual(town.growMap().snapshot());
    const restored = World.restore(grown.snapshot());
    expect(restored.growMap()).toBe(restored);
    expect(restored.snapshot()).toEqual(grown.snapshot());
  });
});
