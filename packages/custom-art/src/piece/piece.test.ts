import { describe, expect, it } from 'vitest';
import { ManualTime } from '@agent-village/director';
import { TileGrid, World } from '@agent-village/sim';
import { canvasFor } from '../kit/conventions.js';
import { PixelGrid } from '../grid/pixel-grid.js';
import { autoOutline, drawRect } from '../grid/toolkit.js';
import { createPiece, gridOf, pieceIdFor, slugify, toCustomKind, validatePiece, withArt, withDetails, withFootprint, type CustomPiece } from './piece.js';

const time = new ManualTime(1_000);

function towerGrid(): PixelGrid {
  const c = canvasFor({ w: 2, h: 2 }, 'tall');
  return autoOutline(drawRect(PixelGrid.blank(c.width, c.height), 16, 40, 47, 125, 17, { filled: true }));
}

function tower(): CustomPiece {
  const made = createPiece(
    {
      title: 'Castle tower',
      description: 'A tall stone tower; a landmark for the village.',
      category: 'housing',
      footprint: { w: 2, h: 2 },
      size: 'tall',
      grid: towerGrid(),
      build: { instant: false, cost: { stone: 6 }, workSeconds: 40 },
      tags: ['tower', 'shelter'],
      provenance: { kind: 'drawn' },
    },
    time,
  );
  if (!made.ok) throw new Error(made.message);
  return made.piece;
}

describe('a custom piece', () => {
  it('is created with a namespaced id, derived anchor and sort line, and times from the clock', () => {
    const p = tower();
    expect(p).toMatchObject({ id: 'custom:castle_tower', format: 'agent-village.custom-piece', version: 1, createdAtMs: 1_000, updatedAtMs: 1_000, blocksMovement: true });
    expect(p.art).toMatchObject({ palette: 'lpc-revised-1', size: 'tall', width: 64, height: 128, anchor: { x: 16, y: 127 }, sortY: 127 });
    expect(p.art.rows).toHaveLength(128);
    expect(gridOf(p).equals(towerGrid())).toBe(true);
    // Plain JSON: survives a round trip unchanged.
    expect(validatePiece(JSON.parse(JSON.stringify(p)))).toEqual({ ok: true, piece: p });
  });

  it('makes ids from titles that the simulation accepts, and numbers them past taken ones', () => {
    expect(slugify('Ünïcode Flag!! of the North-West')).toBe('unicode_flag_of_the_north_west');
    expect(slugify('!!!')).toBe('piece');
    expect(slugify('x'.repeat(60))).toHaveLength(40);
    const taken = new Set(['custom:flag', 'custom:flag_2']);
    expect(pieceIdFor('Flag', (id) => taken.has(id))).toBe('custom:flag_3');
    expect(pieceIdFor('y'.repeat(60), (id) => id === `custom:${'y'.repeat(40)}`)).toBe(`custom:${'y'.repeat(38)}_2`);
  });

  it('names every problem in one readable message', () => {
    const p = tower();
    const bad = validatePiece({
      ...p,
      id: 'castle',
      title: '',
      category: 'castles',
      footprint: { w: 5, h: 1 },
      build: { instant: false, cost: { gold: 1 }, workSeconds: 0 },
      tags: ['site'],
      art: { ...p.art, palette: 'other' },
      provenance: { kind: 'stolen' },
      updatedAtMs: 1,
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.message.startsWith('This piece is not valid: ')).toBe(true);
      for (const bit of ['custom:name', 'title', 'category', 'gold', 'work', 'reserved', 'footprint', 'palette', 'provenance.kind', 'before createdAtMs']) expect(bad.message).toContain(bit);
    }
  });

  it('checks the art against the canvas for its footprint', () => {
    const p = tower();
    const short = validatePiece({ ...p, art: { ...p.art, rows: p.art.rows.slice(1) } });
    expect(short.ok ? '' : short.message).toContain('has 127 rows');
    const badChar = validatePiece({ ...p, art: { ...p.art, rows: [`x${(p.art.rows[0] ?? '').slice(1)}`, ...p.art.rows.slice(1)] } });
    expect(badChar.ok ? '' : badChar.message).toContain('"x" is not a palette character');
    const wrongAnchor = validatePiece({ ...p, art: { ...p.art, anchor: { x: 32, y: 127 } } });
    expect(wrongAnchor.ok ? '' : wrongAnchor.message).toContain('anchor must be (16, 127)');
    const wrongSize = validatePiece({ ...p, footprint: { w: 1, h: 1 } });
    expect(wrongSize.ok ? '' : wrongSize.message).toContain('1x1 tall canvas is 32x96');
  });

  it('drops unknown fields instead of carrying them along', () => {
    const p = tower();
    const out = validatePiece({ ...p, sneaky: 'x', art: { ...p.art, extra: 1 } });
    expect(out.ok && 'sneaky' in out.piece).toBe(false);
    expect(out.ok && 'extra' in out.piece.art).toBe(false);
  });

  it('changes details, art and footprint with a new updated time, keeping the id', () => {
    const p = tower();
    time.advance(500);
    const renamed = withDetails(p, { title: 'Watchtower', blocksMovement: false }, time);
    expect(renamed).toMatchObject({ ok: true, piece: { id: p.id, title: 'Watchtower', blocksMovement: false, updatedAtMs: 1_500, createdAtMs: 1_000 } });
    const blank = withArt(p, PixelGrid.blank(64, 128), time);
    expect(blank.ok && gridOf(blank.piece).opaqueCount()).toBe(0);
    expect(withArt(p, PixelGrid.blank(32, 32), time).ok).toBe(false);
    const moved = withFootprint(p, { w: 3, h: 3 }, 'tall', time);
    expect(moved.ok && [moved.piece.art.width, moved.piece.art.height, moved.piece.art.anchor.y]).toEqual([96, 192, 191]);
    // The art stays on the ground line, centred.
    expect(gridOf(p).bounds()).toMatchObject({ x0: 15, y1: 126 });
    expect(moved.ok && gridOf(moved.piece).bounds()).toMatchObject({ x0: 31, y1: 190 });
    expect(withFootprint(p, { w: 9, h: 1 }, 'tall', time).ok).toBe(false);
  });

  it('becomes a simulation kind that a real world registers, places, builds, saves and restores', () => {
    const p = tower();
    const flagMade = createPiece({ title: 'Flag', description: 'A bright flag.', footprint: { w: 1, h: 1 }, size: 'standard', grid: PixelGrid.blank(32, 64), provenance: { kind: 'drawn' } }, time);
    if (!flagMade.ok) throw new Error(flagMade.message);
    const flag = flagMade.piece;
    expect(toCustomKind(flag)).toEqual({ id: 'custom:flag', title: 'Flag', description: 'A bright flag.', category: 'decoration', footprint: { w: 1, h: 1 }, blocksMovement: false, build: { instant: true } });

    const world = World.fromParts({ mode: 'survival', seed: 7, grid: new TileGrid(16, 12, 'grass'), villagers: [{ id: 'mia', name: 'Mia', at: { x: 2, y: 2 } }] });
    expect(world.registerCustomKind(toCustomKind(p))).toEqual({ ok: true });
    expect(world.registerCustomKind(toCustomKind(flag))).toEqual({ ok: true });
    expect(world.place({ placeable: p.id, near: 'mia', source: 'user' })).toMatchObject({ accepted: true, cost: { stone: 6 } });
    expect(world.place({ placeable: flag.id, at: { x: 12, y: 9 }, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.map.featureAt(12, 9)?.kind).toBe('custom:flag');
    world.completeConstructionNow();
    expect(world.features().find((f) => f.kind === p.id)).toMatchObject({ w: 2, h: 2 });

    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.customKinds()).toEqual([toCustomKind(p), toCustomKind(flag)]);
    expect(restored.features().map((f) => f.kind).sort()).toEqual(['custom:castle_tower', 'custom:flag']);
    expect(restored.restoreReport()).toEqual([]);
  });
});
