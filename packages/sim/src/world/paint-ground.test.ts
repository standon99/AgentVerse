import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { sketchWorld } from '../testing/sketch-world.js';

/** A hut at 2,1 (two by two), a road at 1,4 and 2,4, a tree and flowers, and a stream through 2..11,3. */
function yard() {
  return sketchWorld({
    rows: ['............', '..h.........', '............', 'oS..........', '.##.....T.*.', '............'],
    elevation: ['999999999999', '999999999999', '999999999999', '987654321000', '999999999999', '999999999999'],
    villagers: { mia: [8, 0] },
  });
}

describe('painting ground (the setGround edit)', () => {
  it('paints a free tile and says so', () => {
    const world = yard();
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.previewUserEdit({ type: 'setGround', x: 6, y: 1, ground: 'sand' })).toEqual({ ok: true });
    expect(world.applyUserEdit({ type: 'setGround', x: 6, y: 1, ground: 'sand' })).toEqual({ ok: true });
    expect(world.map.groundAt(6, 1)).toBe('sand');
    expect(events).toMatchObject([{ type: 'groundChanged', x: 6, y: 1, ground: 'sand' }]);
  });

  it('painting the ground a tile already has is a silent no-op', () => {
    const world = yard();
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.applyUserEdit({ type: 'setGround', x: 6, y: 1, ground: 'grass' })).toEqual({ ok: true });
    expect(events).toEqual([]);
  });

  it('refuses ground under a building, on every tile of its footprint', () => {
    const world = yard();
    for (const [x, y] of [[2, 1], [3, 1], [2, 2], [3, 2]] as const) {
      const edit = { type: 'setGround', x, y, ground: 'sand' } as const;
      const reason = 'the ground under a hut cannot be repainted';
      expect(world.previewUserEdit(edit)).toEqual({ ok: false, reason });
      expect(world.applyUserEdit(edit)).toEqual({ ok: false, reason });
      expect(world.map.groundAt(x, y)).toBe('grass');
    }
  });

  it('refuses ground under a site that Creative finished at the switch, as it does under a building', () => {
    const world = yard();
    world.setMode('survival');
    const placed = world.place({ placeable: 'hut', at: { x: 6, y: 0 }, source: 'director' });
    expect(placed.accepted, placed.accepted ? '' : placed.reason).toBe(true);
    world.setMode('creative');
    expect(world.applyUserEdit({ type: 'setGround', x: 6, y: 0, ground: 'sand' })).toEqual({ ok: false, reason: 'the ground under a hut cannot be repainted' });
  });

  it('refuses ground under a road, even to paint it as road', () => {
    const world = yard();
    const reason = 'the ground under a road cannot be repainted';
    expect(world.previewUserEdit({ type: 'setGround', x: 1, y: 4, ground: 'dirt' })).toEqual({ ok: false, reason });
    expect(world.applyUserEdit({ type: 'setGround', x: 2, y: 4, ground: 'dirt' })).toEqual({ ok: false, reason });
    expect(world.applyUserEdit({ type: 'setGround', x: 2, y: 4, ground: 'road' })).toEqual({ ok: false, reason });
    expect(world.map.groundAt(2, 4)).toBe('road');
  });

  it('refuses ground under water', () => {
    const world = yard();
    expect(world.map.waterAt(5, 3)).toBeGreaterThan(0);
    const reason = 'the ground under water cannot be repainted';
    expect(world.previewUserEdit({ type: 'setGround', x: 5, y: 3, ground: 'sand' })).toEqual({ ok: false, reason });
    expect(world.applyUserEdit({ type: 'setGround', x: 5, y: 3, ground: 'sand' })).toEqual({ ok: false, reason });
    expect(world.map.groundAt(5, 3)).toBe('grass');
  });

  it('still refuses unknown grounds and tiles off the map, with the usual reasons', () => {
    const world = yard();
    expect(world.applyUserEdit({ type: 'setGround', x: 6, y: 1, ground: 'lava' })).toEqual({ ok: false, reason: 'unknown ground kind "lava"' });
    expect(world.applyUserEdit({ type: 'setGround', x: 60, y: 1, ground: 'sand' })).toEqual({ ok: false, reason: 'tile 60,1 is off the map' });
  });

  it('leaves trees and flowers standing on repainted ground', () => {
    const world = yard();
    expect(world.applyUserEdit({ type: 'setGround', x: 8, y: 4, ground: 'stone' })).toEqual({ ok: true });
    expect(world.applyUserEdit({ type: 'setGround', x: 10, y: 4, ground: 'dirt' })).toEqual({ ok: true });
    expect(world.map.featureAt(8, 4)?.kind).toBe('tree');
    expect(world.map.featureAt(10, 4)?.kind).toBe('flowers');
    expect(world.map.groundAt(8, 4)).toBe('stone');
  });

  it('restoring ground (an undo) is not bound by the painting rules', () => {
    const world = yard();
    expect(world.applyUserEdit({ type: 'restoreGround', x: 1, y: 4, ground: 'grass' })).toEqual({ ok: true });
    expect(world.map.groundAt(1, 4)).toBe('grass');
    expect(world.applyUserEdit({ type: 'restoreGround', x: 1, y: 4, ground: 'lava' })).toMatchObject({ ok: false });
  });
});
