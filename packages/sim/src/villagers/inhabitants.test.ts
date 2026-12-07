import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { sketchWorld } from '../testing/sketch-world.js';
import { MAX_VILLAGERS, World } from '../world.js';

describe('moving into the village', () => {
  it('takes the next unused name from the theme and stands on a free dry tile near the start, with empty hands', () => {
    const world = World.generate({ seed: 3, villagerCount: 2, autonomy: { enabled: false } });
    expect(world.villagers().map((v) => v.name)).toEqual(['Mia', 'Otto']);
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    const result = world.addInhabitant({ id: 'new-1' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { villager } = result;
    expect(villager.name).toBe('Lena');
    expect(world.villager('new-1')?.name).toBe('Lena');
    expect(world.villagers().filter((v) => v.id !== 'new-1').some((v) => v.x === villager.x && v.y === villager.y)).toBe(false);
    expect(world.map.waterAt(villager.x, villager.y)).toBe(0);
    expect(villager.inventory).toEqual({});
    expect(events).toContainEqual(expect.objectContaining({ type: 'villagerAdded', villagerId: 'new-1', name: 'Lena' }));
  });

  it('gives a name back once its villager has left, and numbers names past the end of the list', () => {
    const world = World.generate({ seed: 3, villagerCount: 2, autonomy: { enabled: false } });
    world.removeVillager('mia');
    expect(world.nextVillagerName()).toBe('Mia');
    const listed = sketchWorld({ rows: ['.....', '.....'], villagers: { mia: [0, 0] }, theme: { ...world.theme, villagerNames: ['Mia', 'Otto'] } });
    expect(listed.nextVillagerName()).toBe('Otto');
    expect(listed.addInhabitant({ id: 'o' })).toMatchObject({ ok: true });
    expect(listed.nextVillagerName()).toBe('Mia 2');
  });

  it(`refuses past ${MAX_VILLAGERS} villagers, a taken or unsafe id, and an unusable name, changing nothing`, () => {
    const world = World.generate({ seed: 4, villagerCount: MAX_VILLAGERS - 1, autonomy: { enabled: false } });
    expect(world.addInhabitant({ id: 'mia' })).toEqual({ ok: false, reason: 'a villager with the id "mia" already lives here' });
    expect(world.addInhabitant({ id: '../escape' })).toMatchObject({ ok: false });
    expect(world.addInhabitant({ id: '' })).toMatchObject({ ok: false });
    expect(world.addInhabitant({ id: 'blank', name: '   ' })).toEqual({ ok: false, reason: 'a name needs some text' });
    expect(world.addInhabitant({ id: 'long', name: 'x'.repeat(41) })).toMatchObject({ ok: false });
    expect(world.villagers()).toHaveLength(MAX_VILLAGERS - 1);
    expect(world.addInhabitant({ id: 'last' })).toMatchObject({ ok: true });
    expect(world.addInhabitant({ id: 'one-too-many' })).toEqual({ ok: false, reason: `the village is full: at most ${MAX_VILLAGERS} villagers live here` });
    expect(world.villagers()).toHaveLength(MAX_VILLAGERS);
  });

  it('refuses when nowhere near the village is free to stand on', () => {
    const world = sketchWorld({ rows: ['.W', 'WW'], villagers: { mia: [0, 0] } });
    expect(world.addInhabitant({ id: 'otto' })).toEqual({ ok: false, reason: 'there is no free tile near the village to stand on' });
  });

  it('is deterministic and survives a snapshot', () => {
    const make = (): World => {
      const world = World.generate({ seed: 'register', villagerCount: 3, autonomy: { enabled: false } });
      world.addInhabitant({ id: 'n1' });
      world.addInhabitant({ id: 'n2', name: 'Bea' });
      return world;
    };
    const a = make();
    expect(a.snapshot()).toEqual(make().snapshot());
    const restored = World.restore(JSON.parse(JSON.stringify(a.snapshot())));
    expect(restored.villager('n1')?.name).toBe('Bram');
    expect(restored.villager('n2')?.name).toBe('Bea');
  });
});
