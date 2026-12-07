import { describe, expect, it } from 'vitest';
import type { WorldChange } from '@agent-village/protocol';
import { World } from '@agent-village/sim';
import { InMemoryDocumentStore, type Scheduler } from '../ports.js';
import { WorldService } from './world-service.js';
import { buildWorldView, translateEvent } from './world-translation.js';

const idle: Scheduler = { schedule: () => () => undefined };

async function started(): Promise<{ service: WorldService; world: World; changes: WorldChange[] }> {
  const service = new WorldService({ store: new InMemoryDocumentStore(), scheduler: idle, now: () => 1_000_000, newSeed: () => 3, reportError: () => undefined, log: () => undefined });
  await service.start();
  service.setGameMode('creative');
  const changes: WorldChange[] = [];
  service.onUpdate((update) => changes.push(...update.changes));
  return { service, world: service.world, changes };
}

function dryTile(world: World): { x: number; y: number } {
  for (let y = 3; y < world.map.height - 3; y++) for (let x = 3; x < world.map.width - 3; x++) if (world.map.waterAt(x, y) === 0 && !world.map.featureAt(x, y) && world.map.groundAt(x, y) === 'grass') return { x, y };
  throw new Error('no dry tile');
}

describe('animals in the world view and its updates', () => {
  it('carries every animal in the initial view, with its walk', async () => {
    const { service, world } = await started();
    const at = dryTile(world);
    world.place({ placeable: 'chicken', at, source: 'user' });
    world.place({ placeable: 'cow', at: { x: at.x + 2, y: at.y }, source: 'user' });
    world.step(60_000);
    const view = buildWorldView(world, { x: 0, y: 0 });
    expect(view.animals.map((a) => a.species).sort()).toEqual(['chicken', 'cow']);
    expect(view.animals.every((a) => a.id.length > 0 && a.held === false)).toBe(true);
    expect(service.view().animals).toHaveLength(2);
  });

  it('translates added, planned, state, held, placed and removed events', async () => {
    const { service, world, changes } = await started();
    const at = dryTile(world);
    world.place({ placeable: 'sheep', at, source: 'user' });
    service.flushNow();
    const added = changes.find((c) => c.type === 'animal-added');
    expect(added).toMatchObject({ type: 'animal-added', animal: { species: 'sheep', x: at.x, y: at.y, state: 'idle', held: false } });
    const id = added?.type === 'animal-added' ? added.animal.id : '';
    world.step(10 * 60_000);
    service.flushNow();
    const types = new Set(changes.map((c) => c.type));
    expect(types.has('animal-movement') || types.has('animal-state')).toBe(true);
    const plan = changes.find((c) => c.type === 'animal-movement');
    if (plan?.type === 'animal-movement') {
      expect(plan.animalId).toBe(id);
      expect(plan.plan.steps.length).toBeGreaterThan(0);
    }
    changes.length = 0;
    expect(service.pickUpAnimal(id)).toMatchObject({ ok: true });
    const to = { x: at.x + 1, y: at.y + 1 };
    const reply = service.dropAnimal(id, to);
    expect(reply.outcome).toBe('placed');
    service.flushNow();
    expect(changes.filter((c) => c.type === 'animal-held').map((c) => (c.type === 'animal-held' ? c.held : null))).toEqual([true, false]);
    expect(changes).toContainEqual({ type: 'animal-placed', animalId: id, at: to });
    changes.length = 0;
    world.removeAnimal(id);
    service.flushNow();
    expect(changes).toContainEqual({ type: 'animal-removed', animalId: id });
  });

  it('translates one event of each animal kind without help from the world', () => {
    expect(translateEvent({ type: 'animalRemoved', timeMs: 1, animalId: 'a1' }, () => undefined)).toEqual([{ type: 'animal-removed', animalId: 'a1' }]);
    expect(translateEvent({ type: 'animalStateChanged', timeMs: 5, animalId: 'a1', state: 'grazing', animation: 'graze', at: { x: 2, y: 3 }, facing: 'e' }, () => undefined)).toEqual([
      { type: 'animal-state', animalId: 'a1', state: 'grazing', at: { x: 2, y: 3 }, facing: 'e', atMs: 5 },
    ]);
  });
});

describe('picking an animal up', () => {
  it('puts it down where the simulation allows, and leaves it where it stood when the tile will not take it', async () => {
    const { service, world } = await started();
    const at = dryTile(world);
    world.place({ placeable: 'cow', at, source: 'user' });
    const id = world.animals()[0]?.id ?? '';
    expect(service.pickUpAnimal(id)).toEqual({ ok: true, from: at });
    expect(world.animal(id)?.held).toBe(true);
    const wet = { x: 0, y: 0 };
    for (let y = 0; y < world.map.height; y++) for (let x = 0; x < world.map.width; x++) if (world.map.waterAt(x, y) > 0) Object.assign(wet, { x, y });
    const refused = service.dropAnimal(id, wet);
    expect(refused).toMatchObject({ outcome: 'returned', at });
    expect(refused.reason).toMatch(/stayed where it was/);
    expect(world.animal(id)?.held).toBe(false);
    // Escape: no tile at all.
    service.pickUpAnimal(id);
    expect(service.dropAnimal(id, null)).toMatchObject({ outcome: 'returned', at });
    expect(world.animal(id)?.held).toBe(false);
    expect(service.pickUpAnimal('nobody')).toMatchObject({ ok: false });
  });
});

describe('asking the simulation what a villager can do', () => {
  it('answers from the simulation itself and leaves the real world alone', async () => {
    const { service, world } = await started();
    const mia = world.villagers()[0];
    const before = JSON.stringify(world.snapshot());
    const answer = service.availableActions(mia?.id ?? '', ['read', 'sit_bench', 'watch_water', 'not_an_action']);
    expect(answer).not.toContain('not_an_action');
    expect(JSON.stringify(world.snapshot())).toBe(before);
    // What it says matches what the world itself does with the same request.
    for (const actionId of ['read', 'sit_bench', 'watch_water']) {
      const copy = World.restore(structuredClone(world.snapshot()));
      expect(answer.includes(actionId), actionId).toBe(copy.submitIntent({ villagerId: mia?.id ?? '', actionId, source: 'user' }).accepted);
    }
    expect(service.availableActions('nobody', ['read'])).toEqual([]);
  });
});
