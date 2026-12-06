import { describe, expect, it } from 'vitest';
import { ManualTime } from '@agent-village/director';
import { ProceduralArtist } from '../artist/procedural/procedural-artist.js';
import type { CustomPiece } from '../piece/piece.js';
import { InMemoryPieceLibrary } from './library.js';
import { addToLibrary, exportPack, exportPiece, importArt, PACK_FORMAT } from './pack.js';

const time = new ManualTime(10_000);
const artist = new ProceduralArtist({ clock: time });

function make(text: string, seed = 1): CustomPiece {
  const r = artist.draw({ text, seed });
  if (!r.ok) throw new Error(r.message);
  return r.piece;
}

describe('InMemoryPieceLibrary', () => {
  it('saves, lists newest first, gets, renames, duplicates and deletes', async () => {
    const lib = new InMemoryPieceLibrary(time);
    const flag = make('a red flag');
    expect(await lib.save(flag)).toEqual({ ok: true, value: flag });
    time.advance(1_000);
    const tower = make('a stone tower');
    await lib.save(tower);
    expect((await lib.list()).map((p) => p.id)).toEqual([tower.id, flag.id]);
    expect(await lib.get(flag.id)).toEqual(flag);

    time.advance(1_000);
    const renamed = await lib.rename(flag.id, 'Village banner');
    expect(renamed).toMatchObject({ ok: true, value: { id: flag.id, title: 'Village banner', updatedAtMs: 12_000 } });
    expect((await lib.list())[0]?.id).toBe(flag.id);
    expect(await lib.rename(flag.id, '')).toMatchObject({ ok: false, message: expect.stringContaining('title') });
    expect(await lib.rename('custom:nope', 'X')).toMatchObject({ ok: false });

    const copy = await lib.duplicate(flag.id);
    expect(copy).toMatchObject({ ok: true, value: { id: 'custom:village_banner_copy', title: 'Village banner copy', createdAtMs: 12_000 } });
    const copy2 = await lib.duplicate(flag.id, 'Village banner copy');
    expect(copy2.ok && copy2.value.id).toBe('custom:village_banner_copy_2');
    expect(copy.ok && copy.value.art).toEqual((await lib.get(flag.id))?.art);

    expect(await lib.delete(tower.id)).toBe(true);
    expect(await lib.delete(tower.id)).toBe(false);
    expect((await lib.list()).map((p) => p.id).sort()).toEqual([flag.id, 'custom:village_banner_copy', 'custom:village_banner_copy_2'].sort());
    expect(lib.has(flag.id)).toBe(true);
  });

  it('refuses to save an invalid piece', async () => {
    const lib = new InMemoryPieceLibrary(time);
    const bad = { ...make('a red flag'), id: 'flag' };
    expect(await lib.save(bad)).toMatchObject({ ok: false, message: expect.stringContaining('custom:name') });
    expect(await lib.list()).toEqual([]);
  });
});

describe('sharing', () => {
  it('round-trips one piece and a named pack', () => {
    const flag = make('a red flag');
    const cart = make('a market cart');
    const one = importArt(exportPiece(flag));
    expect(one).toEqual({ ok: true, name: flag.title, pieces: [flag], rejected: [] });
    const pack = importArt(exportPack('  Harvest fair  ', [flag, cart]));
    expect(pack).toEqual({ ok: true, name: 'Harvest fair', pieces: [flag, cart], rejected: [] });
    // Rows on their own lines: readable and diffable.
    expect(exportPack('x', [flag]).split('\n').length).toBeGreaterThan(flag.art.rows.length);
  });

  it('adds imported pieces to a library without touching what is there, unless asked', async () => {
    const lib = new InMemoryPieceLibrary(time);
    const flag = make('a red flag');
    await lib.save(flag);
    const other = make('a red flag', 2);
    const tower = make('a tower');
    expect(await addToLibrary(lib, [other, tower])).toEqual([
      { id: flag.id, title: other.title, status: 'renamed', savedAs: 'custom:red_flag_2' },
      { id: tower.id, title: tower.title, status: 'added' },
    ]);
    expect((await lib.get(flag.id))?.art).toEqual(flag.art);
    expect(await addToLibrary(lib, [other], 'skip')).toEqual([{ id: flag.id, title: other.title, status: 'skipped' }]);
    expect(await addToLibrary(lib, [other], 'replace')).toEqual([{ id: flag.id, title: other.title, status: 'replaced' }]);
    expect((await lib.get(flag.id))?.art).toEqual(other.art);
  });

  it('never trusts an imported file', () => {
    const flag = make('a red flag');
    const good = JSON.parse(exportPiece(flag)) as Record<string, unknown>;
    const pack = (pieces: unknown[], extra: Record<string, unknown> = {}): string => JSON.stringify({ format: PACK_FORMAT, version: 1, name: 'p', pieces, ...extra });

    expect(importArt('not json')).toMatchObject({ ok: false, message: expect.stringContaining('not JSON') });
    expect(importArt('[1,2]')).toMatchObject({ ok: false });
    expect(importArt(JSON.stringify({ format: 'something-else' }))).toMatchObject({ ok: false, message: expect.stringContaining('not a piece or a pack') });
    expect(importArt(pack([], { version: 99 }))).toMatchObject({ ok: false, message: expect.stringContaining('version 99') });
    expect(importArt(pack([good]), { maxChars: 100 })).toMatchObject({ ok: false, message: expect.stringContaining('KB') });
    expect(importArt(pack(Array.from({ length: 5 }, () => good)), { maxPieces: 4 })).toMatchObject({ ok: false, message: expect.stringContaining('up to 4') });

    // Ids outside the custom namespace, stock ids, reserved tags, off-palette art, wrong canvas, prototype tricks: each rejected with a reason.
    const hostile = [
      { ...good, id: 'tree' },
      { ...good, id: 'custom:../../etc' },
      { ...good, tags: ['bridge'] },
      { ...good, art: { ...(good['art'] as object), rows: (flag.art.rows as string[]).map((r) => r.replace('.', 'z')) } },
      { ...good, footprint: { w: 8, h: 8 } },
      { ...good, title: 'x'.repeat(5_000) },
      JSON.parse(`{"__proto__": {"polluted": true}, "format": "agent-village.custom-piece"}`) as unknown,
      'a string',
      { ...good, id: 'custom:second' },
      { ...good, id: 'custom:second' },
    ];
    const result = importArt(pack(hostile));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pieces.map((p) => p.id)).toEqual(['custom:second']);
    expect(result.rejected.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 9]);
    const reasons = result.rejected.map((r) => r.message).join('\n');
    for (const bit of ['custom:name', 'reserved', 'not a palette character', 'footprint', 'title', 'must be a JSON object', 'already has the id']) expect(reasons).toContain(bit);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(importArt(pack([{ ...good, id: 'tree' }]))).toMatchObject({ ok: false, message: expect.stringContaining('custom:name') });
  });
});
