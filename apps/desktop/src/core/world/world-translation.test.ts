import { TileGrid, World, type SimEvent } from '@agentverse/sim';
import { describe, expect, it } from 'vitest';
import { buildWorldView, siteProgress, toFeature, translateEvent, worldResourceCounts, worldVillagers } from './world-translation.js';

const never = (): undefined => undefined;

function town(): World {
  const world = World.generate({ seed: 3, villagerCount: 4 });
  const who = world.villagers()[0]?.id ?? '';
  world.place({ placeable: 'town_hall', near: who, source: 'user' });
  return world;
}

describe('town events as view changes', () => {
  it('gives a site what it will become and how far along it is; footprints only when larger than one tile', () => {
    const world = town();
    const view = buildWorldView(world, { x: 0, y: 0 });
    const site = view.features.find((f) => f.site);
    expect(site).toMatchObject({ w: 4, h: 3, site: { feature: 'town_hall', progress: 0 } });
    const tree = view.features.find((f) => f.kind === 'tree');
    expect(tree).toBeDefined();
    expect(tree).not.toHaveProperty('w');
    expect(tree).not.toHaveProperty('site');
    expect(view.weather).toBe(world.weather.kind);
  });

  it('tells a dam tile apart from its spillway, and which way the dam runs', () => {
    const world = World.generate({ seed: 1, villagerCount: 2, mode: 'creative' });
    let at = { x: 1, y: 1 };
    for (let y = 1; y < world.map.height - 1 && at.x === 1; y++) {
      for (let x = 1; x < world.map.width - 1; x++) {
        if (world.map.waterAt(x, y) > 0 && world.map.featureAt(x, y) === undefined) {
          at = { x, y };
          break;
        }
      }
    }
    expect(world.applyUserEdit({ type: 'placeFeature', x: at.x, y: at.y, kind: 'dam' })).toMatchObject({ ok: true });
    const dam = buildWorldView(world, { x: 0, y: 0 }).features.find((f) => f.kind === 'dam');
    expect(dam?.dam).toEqual({ spillway: true, axis: 'row' });
  });

  it('counts materials as the first half of a site and work as the second', () => {
    const needs = { wood: 10, stone: 10 };
    expect(siteProgress({ needs, delivered: {}, workLeftMs: 100, workTotalMs: 100 })).toBe(0);
    expect(siteProgress({ needs, delivered: { wood: 10, stone: 10 }, workLeftMs: 100, workTotalMs: 100 })).toBe(0.5);
    expect(siteProgress({ needs, delivered: { wood: 10, stone: 10 }, workLeftMs: 25, workTotalMs: 100 })).toBe(0.88);
    expect(siteProgress({ needs: {}, delivered: {}, workLeftMs: 50, workTotalMs: 100 })).toBe(0.5);
  });

  it('translates moves, progress, displacement and weather; ignores the rest', () => {
    const world = town();
    const site = world.sites()[0];
    if (!site) throw new Error('no site');
    const progress: SimEvent = { type: 'siteProgress', timeMs: 1, featureId: site.id, placementId: 'p', delivered: { wood: 14, stone: 8 }, workLeftMs: 0, workTotalMs: 90_000 };
    expect(translateEvent(progress, never, (id) => world.map.featureById(id))).toEqual([{ type: 'site-progress', featureId: site.id, progress: 1 }]);
    expect(translateEvent(progress, never)).toEqual([]);
    const moved: SimEvent = { type: 'featureMoved', timeMs: 1, featureId: site.id, from: { x: 1, y: 2 }, to: { x: site.x, y: site.y }, feature: site, by: 'user' };
    expect(translateEvent(moved, never)).toEqual([{ type: 'feature-moved', from: { x: 1, y: 2 }, feature: toFeature(site) }]);
    expect(translateEvent({ type: 'villagerDisplaced', timeMs: 1, villagerId: 'a', from: { x: 1, y: 1 }, to: { x: 2, y: 1 }, reason: 'the water rose' }, never)).toEqual([{ type: 'displaced', villagerId: 'a', to: { x: 2, y: 1 } }]);
    expect(translateEvent({ type: 'weatherChanged', timeMs: 1, from: 'clear', to: 'rain', untilMs: 5 }, never)).toEqual([{ type: 'weather', weather: 'rain' }]);
    expect(translateEvent({ type: 'weatherChanged', timeMs: 1, from: 'rain', to: 'rain', untilMs: 5 }, never)).toEqual([]);
    expect(translateEvent({ type: 'siteCancelled', timeMs: 1, featureId: 'f', placementId: 'p', placeable: 'hut', by: 'user', reason: 'x' }, never)).toEqual([]);
  });

  it('says whether the weather is held, in the whole view and as a change', () => {
    const world = town();
    expect(buildWorldView(world, { x: 0, y: 0 }).weatherHeld).toBe(false);
    world.setMode('creative');
    world.applyUserEdit({ type: 'holdWeather', weather: 'fog' });
    expect(buildWorldView(world, { x: 0, y: 0 })).toMatchObject({ weather: 'fog', weatherHeld: true });
    expect(translateEvent({ type: 'weatherHoldChanged', timeMs: 1, held: true, kind: 'fog' }, never)).toEqual([{ type: 'weather-hold', held: true }]);
    expect(translateEvent({ type: 'weatherHoldChanged', timeMs: 2, held: false, kind: 'fog' }, never)).toEqual([{ type: 'weather-hold', held: false }]);
  });

  it('carries a finished build as a feature change at its top-left tile with the footprint', () => {
    const world = town();
    const changes: ReturnType<typeof translateEvent> = [];
    world.on((e) => changes.push(...translateEvent(e, never, (id) => world.map.featureById(id))));
    world.completeConstructionNow();
    expect(changes).toContainEqual(expect.objectContaining({ type: 'feature', feature: expect.objectContaining({ kind: 'town_hall', w: 4, h: 3 }) }));
  });
});

it('translates bag level, trailing cart and parked load, and sums the storehouses', () => {
  const base = World.fromParts({ seed: 1, grid: new TileGrid(16, 6, 'grass'), villagers: [{ id: 'ada', name: 'Ada', at: { x: 6, y: 3 } }], mode: 'creative' });
  expect(base.applyUserEdit({ type: 'placeFeature', kind: 'cart', x: 3, y: 4 })).toEqual({ ok: true });
  expect(base.applyUserEdit({ type: 'placeFeature', kind: 'storehouse', x: 9, y: 1 })).toEqual({ ok: true });
  const cart = base.features().find((feature) => feature.kind === 'cart')!;
  const store = base.storehouses()[0]!;
  const original = base.snapshot();
  const world = World.restore({
    ...original,
    features: original.features.filter((feature) => feature.id !== cart.id),
    stock: { [store.id]: { wood: 2, fish: 3 } },
    villagers: original.villagers.map((v) => ({ ...v, inventory: { fish: 4 }, cart: { ...cart, x: 5, y: 3, cartLoad: { stone: 8, wood: 4 } } })),
  });
  expect(worldVillagers(world)[0]?.cargo).toEqual({ bag: 2, cart: { id: cart.id, frame: 4, at: { x: 5, y: 3 } } });
  expect(toFeature({ ...cart, cartLoad: { wood: 5 } }).cartFrame).toBe(1);
  expect(worldResourceCounts(world)).toEqual({ wood: 6, stone: 8, stored: { wood: 2, fish: 3 } });
});
