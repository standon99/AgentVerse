import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

/** A stream with a bank on each side: a road from Mia to Otto needs a bridge piece. */
const STREAM: SketchOptions = {
  rows: ['............', '............', '............', 'oS..........', '............', '............', '............', '............'],
  elevation: ['999999999999', '999999999999', '999999999999', '987644321000', '999999999999', '999999999999', '999999999999', '999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
};

const ROAD = { placeable: 'road', from: 'mia', to: 'otto' } as const;

function watch(world: World): SimEvent[] {
  const events: SimEvent[] = [];
  world.on((e) => events.push(e));
  return events;
}

/** The placement and completion events, reduced to what must match between the two ways of finishing. */
function story(events: readonly SimEvent[]): string[] {
  return events.flatMap((e) => (e.type === 'placementAccepted' ? [`accepted:${e.placeable}`] : e.type === 'siteCompleted' ? [`completed:${e.partOf}:${e.placementDone}:${e.placedBy}`] : []));
}

describe('Creative builds at once', () => {
  it('the owner places multi-piece things with no sites: wall, road with bridge, dam, a dragged run', () => {
    const world = sketchWorld(STREAM);
    for (const request of [
      { placeable: 'wall', from: { x: 6, y: 0 }, to: { x: 10, y: 0 } },
      { placeable: 'fence', from: { x: 6, y: 6 }, to: { x: 10, y: 6 } },
      ROAD,
      { placeable: 'dam', at: { x: 5, y: 3 } },
    ] as const) {
      const placed = world.place({ ...request, source: 'user' });
      expect(placed, JSON.stringify([request, placed])).toMatchObject({ accepted: true, siteIds: [], cost: {} });
      expect(world.sites()).toEqual([]);
    }
    expect(world.features().some((f) => f.kind === 'bridge')).toBe(true);
    expect(world.features().filter((f) => f.kind === 'dam').every((f) => f.dam?.holding === true)).toBe(true);
    // Dragging places one tile at a time through the same call.
    for (const x of [7, 8, 9]) expect(world.place({ placeable: 'road', from: { x, y: 4 }, to: { x, y: 4 }, source: 'user' })).toMatchObject({ accepted: true, siteIds: [] });
    expect(world.sites()).toEqual([]);
  });

  it("the orchestrator's hut stands at once, free, and its plan hears it finished", () => {
    const world = sketchWorld(STREAM);
    const events = watch(world);
    const placed = world.place({ placeable: 'hut', at: { x: 9, y: 0 }, source: 'director' });
    expect(placed).toMatchObject({ accepted: true, cost: {}, summary: expect.stringContaining('appears at once') });
    expect(world.map.featureAt(9, 0)?.kind).toBe('hut');
    expect(world.sites()).toEqual([]);
    expect(world.resources()).toEqual({ wood: 0, stone: 0 });
    const accepted = events.find((e) => e.type === 'placementAccepted');
    expect(accepted).toMatchObject({ source: 'director', cost: {} });
    expect(accepted?.type === 'placementAccepted' && accepted.siteIds.length).toBe(1);
    expect(story(events)).toEqual(['accepted:hut', 'completed:hut:true:director']);
  });

  it("the orchestrator's road with a bridge fires the same events as villagers finishing it, in the same order", () => {
    const survival = sketchWorld({ ...STREAM, mode: 'survival' });
    const slow = watch(survival);
    expect(survival.place({ ...ROAD, source: 'director' })).toMatchObject({ accepted: true });
    expect(survival.sites().length).toBeGreaterThan(1);
    survival.completeConstructionNow();

    const creative = sketchWorld(STREAM);
    const fast = watch(creative);
    const placed = creative.place({ ...ROAD, source: 'director' });
    expect(placed).toMatchObject({ accepted: true, cost: {} });
    expect(creative.sites()).toEqual([]);
    expect(story(fast)).toEqual(story(slow));
    expect(story(fast).filter((line) => line.includes(':true:'))).toHaveLength(1);
    expect(story(fast).at(-1)).toContain(':true:');
    // Every site the placement announced is one that was completed.
    const accepted = fast.find((e) => e.type === 'placementAccepted');
    const completed = fast.flatMap((e) => (e.type === 'siteCompleted' ? [e.featureId] : []));
    expect(accepted?.type === 'placementAccepted' && [...accepted.siteIds].sort()).toEqual([...completed].sort());
    expect(creative.features().some((f) => f.kind === 'bridge')).toBe(true);
  });

  it('sites that exist when the mode becomes Creative are finished at that moment, with events', () => {
    const world = sketchWorld({ ...STREAM, mode: 'survival' });
    expect(world.place({ ...ROAD, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.place({ placeable: 'hut', at: { x: 9, y: 0 }, source: 'director' })).toMatchObject({ accepted: true });
    expect(world.place({ placeable: 'dam', at: { x: 5, y: 3 }, source: 'user' })).toMatchObject({ accepted: true });
    const open = world.sites().length;
    expect(open).toBeGreaterThan(3);
    const events = watch(world);
    world.setMode('creative');
    expect(world.sites()).toEqual([]);
    expect(events.filter((e) => e.type === 'siteCompleted')).toHaveLength(open);
    expect(events.filter((e) => e.type === 'siteCompleted' && e.placementDone)).toHaveLength(3);
    expect(world.map.featureAt(9, 0)?.kind).toBe('hut');
    expect(world.features().filter((f) => f.kind === 'dam').every((f) => f.dam?.holding === true)).toBe(true);
  });

  it('a saved world in Creative that still holds sites restores with them built', () => {
    const world = sketchWorld({ ...STREAM, mode: 'survival' });
    world.place({ placeable: 'hut', at: { x: 9, y: 0 }, source: 'user' });
    const saved = JSON.parse(JSON.stringify({ ...world.snapshot(), mode: 'creative' }));
    const restored = World.restore(saved);
    expect(restored.mode).toBe('creative');
    expect(restored.sites()).toEqual([]);
    expect(restored.map.featureAt(9, 0)?.kind).toBe('hut');
  });

  it('Survival is unchanged: sites stay, cost is asked, villagers finish them, switching back adds nothing', () => {
    const world = sketchWorld({ ...STREAM, mode: 'survival' });
    const events = watch(world);
    const placed = world.place({ placeable: 'hut', at: { x: 9, y: 0 }, source: 'director' });
    expect(placed).toMatchObject({ accepted: true, cost: { wood: 6, stone: 2 } });
    expect(world.map.featureAt(9, 0)?.kind).toBe('construction_site');
    expect(world.sites()).toHaveLength(1);
    expect(story(events)).toEqual(['accepted:hut']);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.sites()).toHaveLength(1);
    world.completeConstructionNow();
    expect(story(events)).toEqual(['accepted:hut', 'completed:hut:true:director']);
  });
});
