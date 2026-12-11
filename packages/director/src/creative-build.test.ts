import { describe, expect, it } from 'vitest';
import { World } from '@agentverse/sim';
import { PlanWork } from './plan-work.js';
import { handleWorldEvent } from './world-events.js';

/** Feeds a world's events to the director's own tracking, as the director does, and records what it was told. */
function track(world: World) {
  const work = new PlanWork();
  const told: string[] = [];
  const feedback = {
    markDirty: () => told.push('dirty'),
    changed: () => told.push('changed'),
    remember: (summary: string) => told.push(`remember:${summary}`),
    count: (key: string) => told.push(`count:${key}`),
    forgetRefusals: () => undefined,
    progressed: () => undefined,
    instantPlacement: () => told.push('instant'),
    siteEnded: (placement: string, site: string, done = false) => {
      work.endSite(placement, site, done);
      told.push(`ended:${done}`);
    },
  };
  world.on((event) => handleWorldEvent(event, work, feedback));
  return { work, told };
}

describe('the orchestrator building in Creative', () => {
  it('is tracked as placed, then as finished, so its plan moves on', () => {
    const world = World.generate({ seed: 3, villagerCount: 2, mode: 'creative' });
    const { work, told } = track(world);
    const placed = world.place({ placeable: 'hut', near: world.villagers()[0]!.id, source: 'director' });
    expect(placed).toMatchObject({ accepted: true });
    expect(world.sites()).toEqual([]);
    expect(work.pending).toBe(false);
    expect(told).toContain('count:place:hut');
    expect(told).toContain('count:built:hut');
    expect(told).toContain('ended:true');
    expect(told.indexOf('count:place:hut')).toBeLessThan(told.indexOf('count:built:hut'));
  });

  it('in Survival the same placement stays pending until villagers finish it', () => {
    const world = World.generate({ seed: 3, villagerCount: 2, mode: 'survival' });
    const { work } = track(world);
    expect(world.place({ placeable: 'hut', near: world.villagers()[0]!.id, source: 'director' })).toMatchObject({ accepted: true });
    expect(work.pending).toBe(true);
    world.completeConstructionNow();
    expect(work.pending).toBe(false);
  });
});
