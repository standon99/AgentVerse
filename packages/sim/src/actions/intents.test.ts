import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

const WOODS: SketchOptions = {
  rows: [
    '............',
    '.T........T.',
    '............',
    '............',
    '.....T......',
    '............',
  ],
  villagers: { mia: [5, 2], otto: [6, 5], ada: [0, 5] },
};

const chop = (world: World, villagerId: string, source: 'user' | 'director' | 'autonomy', x = 5, y = 4) =>
  world.submitIntent({ villagerId, actionId: 'chop_tree', target: { type: 'tile', x, y }, source });

describe('intent validation', () => {
  it('rejects unknown actions (internal ones included) and unknown villagers, saying what exists', () => {
    const world = sketchWorld(WOODS);
    const bad = world.submitIntent({ villagerId: 'mia', actionId: 'fly', source: 'director' });
    expect(bad).toMatchObject({ accepted: false, code: 'unknown_action' });
    expect(!bad.accepted && bad.reason).toContain('chop_tree');
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'listen', source: 'director' })).toMatchObject({ code: 'unknown_action' });
    expect(world.submitIntent({ villagerId: 'zed', actionId: 'rest', source: 'director' })).toMatchObject({ code: 'unknown_villager' });
  });

  it('rejects target forms an action does not take, and tiles off the map', () => {
    const world = sketchWorld(WOODS);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'chat', target: { type: 'none' }, source: 'director' })).toMatchObject({ code: 'bad_target' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 99, y: 0 }, source: 'director' })).toMatchObject({ code: 'bad_target' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'chop_tree', target: { type: 'feature', featureId: 'f999' }, source: 'director' })).toMatchObject({ code: 'target_missing' });
  });

  it('announces every rejection as an event with a readable reason', () => {
    const world = sketchWorld(WOODS);
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    world.submitIntent({ villagerId: 'mia', actionId: 'fly', source: 'director' });
    expect(events).toEqual([expect.objectContaining({ type: 'intentRejected', code: 'unknown_action', villagerId: 'mia', source: 'director' })]);
  });

  it('a busy villager takes tasks only from the user, and says why', () => {
    const world = sketchWorld(WOODS);
    world.submitIntent({ villagerId: 'mia', actionId: 'wander', source: 'autonomy' });
    world.setVillagerBusy('mia', true, 'refactoring the parser');
    expect(world.villager('mia')?.task).toBeNull();
    for (const source of ['director', 'autonomy'] as const) {
      const r = world.submitIntent({ villagerId: 'mia', actionId: 'rest', source });
      expect(r).toMatchObject({ accepted: false, code: 'villager_busy' });
      expect(!r.accepted && r.reason).toContain('refactoring the parser');
    }
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'rest', source: 'user' })).toMatchObject({ accepted: true });
    // Becoming busy does not cancel what the user asked for.
    world.setVillagerBusy('mia', true, 'still busy');
    expect(world.villager('mia')?.task?.actionId).toBe('rest');
    world.setVillagerBusy('mia', false);
    expect(world.villager('mia')?.busy).toBeNull();
  });

  it('a busy villager cannot be pulled into a chat by the director', () => {
    const world = sketchWorld(WOODS);
    world.setVillagerBusy('otto', true, 'writing tests');
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'chat', target: { type: 'villager', villagerId: 'otto' }, source: 'director' })).toMatchObject({ code: 'villager_busy' });
  });

  it('only a higher source may interrupt: user > director > autonomy', () => {
    const world = sketchWorld(WOODS);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'wander', source: 'autonomy' })).toMatchObject({ accepted: true });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'rest', source: 'autonomy' })).toMatchObject({ code: 'villager_occupied' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'rest', source: 'director' })).toMatchObject({ accepted: true });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'wander', source: 'autonomy' })).toMatchObject({ code: 'villager_occupied' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'celebrate', source: 'director' })).toMatchObject({ code: 'villager_occupied' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'celebrate', source: 'user' })).toMatchObject({ accepted: true });
    expect(world.villager('mia')?.task).toMatchObject({ actionId: 'celebrate', source: 'user' });
    expect(world.cancelTask('mia', 'director')).toMatchObject({ ok: false });
    expect(world.cancelTask('mia', 'user')).toMatchObject({ ok: true });
  });

  it('two villagers never work the same tree', () => {
    const world = sketchWorld(WOODS);
    expect(chop(world, 'mia', 'director')).toMatchObject({ accepted: true });
    const r = chop(world, 'otto', 'director');
    expect(r).toMatchObject({ accepted: false, code: 'target_reserved' });
    expect(!r.accepted && r.reason).toContain('Mia');
    // With a broad target, the reserved tree is skipped for another one.
    expect(world.submitIntent({ villagerId: 'otto', actionId: 'chop_tree', source: 'director' })).toMatchObject({ accepted: true });
  });

  it('rejects places that cannot be reached', () => {
    const world = sketchWorld({ rows: ['.ooo.', '.o.o.', '.ooo.'], villagers: { mia: [2, 1] } });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 0, y: 0 }, source: 'director' })).toMatchObject({
      accepted: false,
      code: 'unreachable',
    });
  });
});

describe('the world works around the user', () => {
  it('what the user placed only the user may change', () => {
    const world = sketchWorld(WOODS);
    expect(world.applyUserEdit({ type: 'placeFeature', x: 8, y: 4, kind: 'tree' })).toEqual({ ok: true });
    for (const source of ['director', 'autonomy'] as const) {
      const r = chop(world, 'otto', source, 8, 4);
      expect(r).toMatchObject({ accepted: false, code: 'protected' });
      expect(!r.accepted && r.reason).toContain('placed by the user');
    }
    expect(chop(world, 'otto', 'user', 8, 4)).toMatchObject({ accepted: true });
  });

  it('protected zones are off limits to everyone but the user; broad targets look elsewhere', () => {
    const world = sketchWorld(WOODS);
    world.applyUserEdit({ type: 'protectZone', id: 'garden', label: 'garden', rect: { x0: 4, y0: 3, x1: 6, y1: 5 } });
    expect(chop(world, 'mia', 'director')).toMatchObject({ accepted: false, code: 'protected' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'plant_sapling', target: { type: 'tile', x: 4, y: 3 }, source: 'autonomy' })).toMatchObject({ code: 'protected' });
    // The nearest tree is in the garden; the farther ones outside it are chosen instead.
    const r = world.submitIntent({ villagerId: 'mia', actionId: 'chop_tree', source: 'autonomy' });
    expect(r).toMatchObject({ accepted: true });
    expect(world.villager('mia')?.task?.phase).toBe('walking');
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.map.featureAt(5, 4)?.kind).toBe('tree');
    expect(world.applyUserEdit({ type: 'unprotectZone', id: 'garden' })).toEqual({ ok: true });
    expect(chop(world, 'mia', 'director')).toMatchObject({ accepted: true });
  });

  it('refuses a dam whose flood or drought would reach a protected zone, unless the user asks', () => {
    const fork: SketchOptions = {
      rows: ['...........', '.....S.....', '...........', '...........', '...........', '...........', '...........', '...........'],
      elevation: ['99999999999', '99999899999', '99999799999', '99934654999', '99929993999', '99919992999', '99909991999', '99909990999'],
      villagers: { mia: [9, 1] },
    };
    const base = sketchWorld(fork);
    const snap = base.snapshot();
    const world = World.restore({ ...snap, villagers: snap.villagers.map((v) => ({ ...v, inventory: { wood: 4, stone: 2 } })) });
    // The user's watermill pond is the right-hand branch, currently dry.
    world.applyUserEdit({ type: 'protectZone', id: 'mill', label: 'mill race', rect: { x0: 7, y0: 5, x1: 7, y1: 7 } });
    const r = world.submitIntent({ villagerId: 'mia', actionId: 'build_dam', target: { type: 'tile', x: 4, y: 3 }, source: 'director' });
    expect(r).toMatchObject({ accepted: false, code: 'precondition' });
    expect(!r.accepted && r.reason).toContain('mill race');
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'build_dam', target: { type: 'tile', x: 4, y: 3 }, source: 'user' })).toMatchObject({ accepted: true });
  });

  it('nature never decays the user\'s things, though their plants still grow', () => {
    const world = sketchWorld(WOODS);
    world.applyUserEdit({ type: 'placeFeature', x: 8, y: 2, kind: 'sapling' });
    world.applyUserEdit({ type: 'placeFeature', x: 9, y: 4, kind: 'stump' });
    world.submitIntent({ villagerId: 'ada', actionId: 'plant_sapling', target: { type: 'tile', x: 2, y: 4 }, source: 'director' });
    world.step(40 * 60_000);
    // A wild stump sprouts or rots within three minutes; a hand-placed stump stays.
    expect(world.map.featureAt(9, 4)?.kind).toBe('stump');
    expect(['young_tree', 'tree']).toContain(world.map.featureAt(8, 2)?.kind);
    expect(['young_tree', 'tree']).toContain(world.map.featureAt(2, 4)?.kind);
  });

  it('user edits are validated and mark tiles as the user\'s', () => {
    const world = sketchWorld(WOODS);
    expect(world.applyUserEdit({ type: 'placeFeature', x: 50, y: 0, kind: 'tree' })).toMatchObject({ ok: false });
    expect(world.applyUserEdit({ type: 'placeFeature', x: 0, y: 0, kind: 'castle' })).toMatchObject({ ok: false });
    expect(world.applyUserEdit({ type: 'setGround', x: 3, y: 3, ground: 'dirt' })).toEqual({ ok: true });
    expect(world.map.isUserTile(3, 3)).toBe(true);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'plant_sapling', target: { type: 'tile', x: 3, y: 3 }, source: 'director' })).toMatchObject({ code: 'protected' });
  });
});

describe('director plans', () => {
  it('parses a model reply, submits each intent as the director and reports what it could not read', () => {
    const world = sketchWorld(WOODS);
    const reply = JSON.stringify({
      intents: [
        { villager: 'mia', action: 'chop_tree', target: { x: 5, y: 4 } },
        { villager: 'otto', action: 'rest' },
        { villager: 'ada', action: 'go_to', target: { x: 'far' } },
        { action: 'rest' },
      ],
    });
    const { results, errors } = world.submitDirectorPlan(reply);
    expect(results.map((r) => r.accepted)).toEqual([true, true]);
    expect(world.villager('mia')?.task?.source).toBe('director');
    expect(errors).toHaveLength(2);
    expect(world.submitDirectorPlan('not json').errors).toEqual(['the reply is not valid JSON']);
  });
});
