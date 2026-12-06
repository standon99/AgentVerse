import { describe, expect, it } from 'vitest';
import { ManualTime } from '@agent-village/director';
import { validateCustomKind, createDefaultKinds } from '@agent-village/sim';
import { footprintLabel } from '../../kit/conventions.js';
import { gridOf, toCustomKind } from '../../piece/piece.js';
import { ARCHETYPES, ProceduralArtist, titleFromText } from './procedural-artist.js';
import { parseRequest } from './request.js';

const artist = new ProceduralArtist({ clock: new ManualTime(0) });

function draw(text: string, seed = 1, footprint?: { w: number; h: number }) {
  const r = artist.draw({ text, seed, ...(footprint !== undefined ? { footprint } : {}) });
  if (!r.ok) throw new Error(r.message);
  return r;
}

/** Share of pixels that differ between two drawings on the same canvas. */
function difference(a: string, b: string, seedA: number, seedB: number): number {
  const ga = gridOf(draw(a, seedA).piece);
  const gb = gridOf(draw(b, seedB).piece);
  if (ga.width !== gb.width || ga.height !== gb.height) return 1;
  let diff = 0;
  for (let y = 0; y < ga.height; y++) for (let x = 0; x < ga.width; x++) if (ga.at(x, y) !== gb.at(x, y)) diff++;
  return diff / (ga.width * ga.height);
}

describe('ProceduralArtist', () => {
  it('draws the same piece for the same request and seed, and a visibly different one for another seed', () => {
    for (const text of ['a red flag', 'a stone tower', 'a castle', 'a fountain', 'a market cart', 'a tree']) {
      expect(draw(text, 3).piece).toEqual(draw(text, 3).piece);
      expect(draw(text.toUpperCase(), 3).piece.art).toEqual(draw(text, 3).piece.art);
      // At least 5% of the canvas changes between seeds 1, 2 and 3 (most change far more).
      expect(difference(text, text, 1, 2), text).toBeGreaterThan(0.05);
      expect(difference(text, text, 2, 3), text).toBeGreaterThan(0.05);
    }
  });

  it('draws every archetype at every footprint it supports to the conventions, over many seeds', () => {
    const kinds = createDefaultKinds();
    for (const arch of ARCHETYPES) {
      for (const footprint of arch.footprints) {
        for (let seed = 1; seed <= 30; seed++) {
          const r = draw(arch.keywords[0] ?? arch.id, seed, footprint);
          const where = `${arch.id} ${footprintLabel(footprint)} seed ${seed}`;
          expect(r.archetype, where).toBe(arch.id);
          expect(r.piece.footprint, where).toEqual(footprint);
          expect(r.issues.filter((i) => i.severity !== 'hint'), where).toEqual([]);
          expect(validateCustomKind(toCustomKind(r.piece), kinds.items), where).toEqual([]);
          expect(r.piece.description.length, where).toBeLessThanOrEqual(160);
          expect(r.piece.description, where).not.toMatch(/\b[Aa] [aeiou]/);
        }
      }
    }
    // About 700 drawings; give a slow machine room.
  }, 30_000);

  it('draws the named variants to the conventions too (bushes, pines, obelisks, braziers, banners, stalls...)', () => {
    const variants = ['a bush', 'a berry bush', 'a pine tree', 'a snowy pine', 'an autumn tree', 'a blossom tree', 'an obelisk', 'a statue of a king', 'a brazier', 'a torch', 'a hanging lantern', 'a banner', 'a pennant', 'a pavilion', 'a teepee', 'barrels', 'sacks', 'a fruit stall', 'a fish cart', 'a wooden watchtower', 'a marble fountain', 'a dark stone castle'];
    for (const text of variants) {
      for (let seed = 1; seed <= 8; seed++) {
        const r = draw(text, seed);
        expect(r.issues.filter((i) => i.severity !== 'hint'), `${text} seed ${seed}`).toEqual([]);
      }
    }
  }, 30_000);

  it('reads colours, materials and extras from the words: a red flag on a stone tower', () => {
    const parsed = parseRequest('a red flag on a stone tower', ARCHETYPES, ARCHETYPES[0] as (typeof ARCHETYPES)[number]);
    expect(parsed.archetype.id).toBe('tower');
    expect(parsed.style.material).toBe('stone');
    expect(parsed.style.flag).toEqual({ cloths: ['red'] });
    expect(parsed.style.cloths).toEqual([]);
    const r = draw('a red flag on a stone tower');
    expect(r.piece).toMatchObject({ title: 'Red flag on a stone tower', category: 'housing', blocksMovement: true, build: { instant: false, cost: { stone: expect.any(Number) } } });
    expect(r.piece.description).toContain('red flag');
    expect(r.piece.provenance).toEqual({ kind: 'generated', artist: 'procedural', archetype: 'tower', request: 'a red flag on a stone tower', seed: 1 });
    // The flag is red: palette red-cloth steps appear near the top of the canvas.
    const grid = gridOf(r.piece);
    let red = 0;
    for (let y = 0; y < 40; y++) for (let x = 0; x < grid.width; x++) if ([27, 41, 20, 21].includes(grid.at(x, y))) red++;
    expect(red).toBeGreaterThan(8);
  });

  it('uses the footprint and size words asked for, and says when it cannot', () => {
    expect(draw('a small tent').piece.footprint).toEqual({ w: 1, h: 1 });
    expect(draw('a big tent').piece.footprint).toEqual({ w: 3, h: 3 });
    expect(draw('a 4x4 castle').piece.footprint).toEqual({ w: 4, h: 4 });
    const odd = draw('a tower', 1, { w: 4, h: 4 });
    expect(odd.piece.footprint).toEqual({ w: 2, h: 2 });
    expect(odd.note).toContain('used 2x2 instead of 4x4');
  });

  it('falls back to the nearest archetype for unknown requests, and says so', () => {
    const well = draw('a wishing well');
    expect([well.archetype, well.match]).toEqual(['fountain', 'related']);
    expect(well.note).toContain('nearest thing, a fountain');
    const typo = draw('a fountian');
    expect([typo.archetype, typo.match]).toEqual(['fountain', 'similar']);
    const dragon = draw('a dragon');
    expect([dragon.archetype, dragon.match]).toEqual(['statue', 'default']);
    expect(dragon.note).toContain('drew a statue or obelisk instead');
    expect(dragon.piece.title).not.toBe('Dragon');
    expect(artist.draw({ text: '   ' })).toMatchObject({ ok: false });
  });

  it('gives fresh ids against the library, and titles from the words', () => {
    const taken = new ProceduralArtist({ clock: new ManualTime(0), isTaken: (id) => id === 'custom:red_flag' });
    const r = taken.draw({ text: 'a red flag' });
    expect(r.ok && r.piece.id).toBe('custom:red_flag_2');
    expect(titleFromText('please draw me a red flag!')).toBe('Red flag');
    expect(titleFromText('a flag with a very long name that does not fit in forty characters')).toBeUndefined();
    expect(artist.catalogue().map((c) => c.id)).toEqual(ARCHETYPES.map((a) => a.id));
  });
});
