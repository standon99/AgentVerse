import { describe, expect, it } from 'vitest';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';

const MINUTE = 60_000;

describe('feature variants', () => {
  it('preserves a sapling variant through a move, a JSON save and both growth stages', () => {
    const world = sketchWorld({ rows: Array.from({ length: 6 }, () => '.......') });
    expect(world.applyUserEdit({ type: 'placeFeature', kind: 'sapling', x: 2, y: 2, variant: 0 })).toEqual({ ok: true });
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 2, y: 2 }, to: { x: 4, y: 3 } })).toEqual({ ok: true });
    const saved = world.map.featureAt(4, 3);
    expect(saved).toMatchObject({ kind: 'sapling', variant: 0 });
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.map.featureAt(4, 3)).toEqual(saved);
    runUntil(restored, () => restored.map.featureAt(4, 3)?.kind === 'young_tree', 4 * MINUTE);
    expect(restored.map.featureAt(4, 3)).toMatchObject({ variant: 0, id: saved?.id });
    runUntil(restored, () => restored.map.featureAt(4, 3)?.kind === 'tree', 10 * MINUTE - restored.timeMs);
    expect(restored.map.featureAt(4, 3)).toMatchObject({ variant: 0, id: saved?.id });
    expect(restored.timeMs).toBeGreaterThanOrEqual(6 * MINUTE);
    expect(restored.timeMs).toBeLessThanOrEqual(10 * MINUTE);
  });

  it('keeps the felled tree family when a stump sprouts', () => {
    const base = sketchWorld({ rows: ['.........', '...T.....', '.........'], villagers: { mia: [2, 1] } });
    const world = World.restore({
      ...base.snapshot(),
      features: base.features().map((feature) => ({ ...feature, variant: 317 })),
    });
    expect(world.submitIntent({ villagerId: 'mia', source: 'user', actionId: 'chop_tree', target: { type: 'tile', x: 3, y: 1 } })).toMatchObject({ accepted: true });
    runUntil(world, () => world.map.featureAt(3, 1)?.kind === 'stump');
    const stump = world.map.featureAt(3, 1);
    expect(stump).toMatchObject({ variant: 317 });
    // Keep a vacancy for the stump to fill after the replacement is planted.
    const saved = world.snapshot();
    // The first draw from state 1 selects sprouting when the stump has room.
    const restored = World.restore({ ...saved, treeTarget: 2, rngState: 1 });
    restored.step(3 * MINUTE);
    expect(restored.map.featureAt(3, 1)).toMatchObject({ kind: 'sapling', variant: 317, id: stump?.id });
  });

  it('generates variants deterministically with more than one choice', () => {
    const generate = () => World.generate({ seed: 'seeded-pictures', villagerCount: 0 }).features().filter((feature) => feature.kind === 'tree');
    const trees = generate();
    expect(trees).toEqual(generate());
    expect(trees.every((tree) => Number.isInteger(tree.variant))).toBe(true);
    expect(new Set(trees.map((tree) => tree.variant)).size).toBeGreaterThan(1);
  });

  it.each([-1, 0.5, 1000, Infinity])('rejects the invalid variant %s before replacing a feature', (variant) => {
    const world = sketchWorld({ rows: ['.T.', '...'] });
    expect(world.applyUserEdit({ type: 'placeFeature', x: 1, y: 0, kind: 'rock', variant })).toMatchObject({ ok: false });
    expect(world.map.featureAt(1, 0)?.kind).toBe('tree');
  });
});