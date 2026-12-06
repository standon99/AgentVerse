// node --test runtime/  (needs assets/manifest.json; skipped without it)
//
// A bridge continues a road, so its walking deck must be the road's own band. This renders a
// one-tile road crossing a stream 1, 2 and 3 tiles wide on the bridge (terrainOps for the road
// and water, bridgePieces for the pieces, nothing from the app) and measures the pieces.
//
// Where the bands come from: the ROAD band is read from the rendered pixels (the rows or columns
// where a bank tile differs from plain grass). The DECK band is read from each piece's own
// pixels, not from metadata, with a rule that does not depend on the art being any particular
// colour:
//   east-west  the deck is the longest run of rows that are opaque across the whole piece
//              width (the rails above and below have gaps between their balusters)
//   north-south the rails are the outer columns that never change down the piece's middle
//              rows; the deck is the block of varying (plank) columns between them
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from '../lib/img.mjs';
import { renderBridgeCase } from '../bridge-case.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.join(here, '..', '..', '..', 'assets');
const has = fs.existsSync(path.join(assetsDir, 'manifest.json'));
const M = has ? JSON.parse(fs.readFileSync(path.join(assetsDir, 'manifest.json'), 'utf8')) : null;
const cache = new Map();
const load = (rel) => { if (!cache.has(rel)) cache.set(rel, Img.load(path.join(assetsDir, rel))); return cache.get(rel); };
const T = 32;
const ABOVE_MAX = 12, BELOW_MAX = 12, SIDE_MAX = 8;

const solid = (img, x, y) => img.data[img.idx(x, y) + 3] === 255;
const any = (img, x, y) => img.data[img.idx(x, y) + 3] > 0;
const same = (img, x1, y1, x2, y2) => { const a = img.idx(x1, y1), b = img.idx(x2, y2); return img.data.subarray(a, a + 4).equals(img.data.subarray(b, b + 4)); };
const bbox = (img) => {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (any(img, x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
};
const longestRun = (flags) => {
  let best = null, start = -1;
  for (let i = 0; i <= flags.length; i++) {
    if (i < flags.length && flags[i]) { if (start < 0) start = i; continue; }
    if (start >= 0 && (!best || i - start > best.end - best.start)) best = { start, end: i };
    start = -1;
  }
  return best; // [start, end)
};

// deck band of a piece in its own pixels: { start, end } along the cross axis (rows for ew, columns for ns)
function deckBand(img, orientation) {
  const b = bbox(img);
  if (orientation === 'ew') {
    const rows = [];
    for (let y = 0; y < img.h; y++) { let full = true; for (let x = b.x0; x <= b.x1; x++) if (!solid(img, x, y)) { full = false; break; } rows.push(full); }
    return longestRun(rows);
  }
  const n = b.y1 - b.y0 + 1, mid0 = b.y0 + Math.floor((n - 8) / 2);
  const varying = [];
  for (let x = 0; x < img.w; x++) {
    let isVarying = false, opaqueAll = true;
    for (let y = b.y0; y <= b.y1; y++) if (!solid(img, x, y)) opaqueAll = false;
    for (let y = mid0 + 1; y < mid0 + 8; y++) if (!same(img, x, mid0, x, y)) isVarying = true;
    varying.push(isVarying && opaqueAll);
  }
  return longestRun(varying);
}

const roadAt = (r, x, y) => { const i = r.ground.idx(x, y); return ['0', '1', '2'].some((k) => r.ground.data[i + +k] !== r.dirt.data[i + +k]); };

for (const orientation of ['ew', 'ns']) for (const water of [1, 2, 3]) {
  test(`${orientation} bridge over ${water} tile(s) of water: deck is the road's band, rails stay within limits`, { skip: !has }, () => {
    const r = renderBridgeCase(M, load, orientation, water);
    const ew = orientation === 'ew';
    const [rb0, rb1] = r.roadBand;
    assert.equal(rb1 - rb0, T, 'the road is one tile wide');
    assert.equal(rb0 % T, 0, 'the road band is the road tile row/column');
    const deckPieces = r.placed.filter((p) => p.layer === 'deck');
    assert.equal(deckPieces.length, water + 2, 'one middle per water tile and a landing on each bank');
    const ids = r.placed.map((p) => p.id.replace(/^bridge\./, '')).sort();
    const expectIds = ew
      ? [...Array(water).fill('ew_mid'), 'ew_end_w', 'ew_end_e'].flatMap((s) => [`${s}.back`, `${s}.front`]).sort()
      : [...Array(water).fill('ns_mid'), 'ns_end_n', 'ns_end_s'].sort();
    assert.deepEqual(ids, expectIds);

    // the deck band of every piece (every bridge tile and both landings) coincides with the road band
    const alongCells = []; // absolute pixel extent of each deck piece along the road
    for (const p of deckPieces) {
      const band = deckBand(p.img, orientation);
      assert.ok(band, `${p.id}: no deck found`);
      assert.equal(band.end - band.start, T, `${p.id}: deck is ${band.end - band.start}px, not ${T}`);
      const origin = ew ? p.y : p.x;
      assert.equal(origin + band.start, rb0, `${p.id}: deck starts at ${origin + band.start}, road at ${rb0}`);
      assert.equal(origin + band.end, rb1, `${p.id}: deck ends at ${origin + band.end}, road at ${rb1}`);
      // the deck is solid across its whole length in the piece
      const b = bbox(p.img);
      for (let u = band.start; u < band.end; u++) for (let v = ew ? b.x0 : b.y0; v <= (ew ? b.x1 : b.y1); v++) assert.ok(ew ? solid(p.img, v, u) : solid(p.img, u, v), `${p.id}: hole in the deck`);
      alongCells.push(ew ? [p.x + b.x0, p.x + b.x1 + 1] : [p.y + b.y0, p.y + b.y1 + 1]);
      // nothing beyond the piece's own tile along the road: no overhang where road meets bridge
      const tile0 = (ew ? p.tx : p.ty) * T;
      assert.ok(alongCells.at(-1)[0] >= tile0 && alongCells.at(-1)[1] <= tile0 + T, `${p.id}: spills out of its tile along the road`);
      assert.equal(ew ? p.img.w : p.img.h, T, `${p.id}: one tile long`);
    }
    // the deck runs without a gap or step from landing to landing
    alongCells.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < alongCells.length; i++) assert.equal(alongCells[i][0], alongCells[i - 1][1], 'gap or overlap between deck pieces');
    const start = alongCells[0][0], end = alongCells.at(-1)[1];
    // the road meets the deck's two ends exactly: road on every band row beside it, none just outside
    const isRoad = (along, cross) => (ew ? roadAt(r, along, cross) : roadAt(r, cross, along));
    for (const [along, label] of [[start - 1, 'start'], [end, 'end']]) {
      for (let c = rb0; c < rb1; c++) assert.ok(isRoad(along, c), `no road beside the deck's ${label} at band position ${c - rb0}`);
      assert.ok(!isRoad(along, rb0 - 1) && !isRoad(along, rb1), `road wider than its band beside the deck's ${label}`);
    }

    // rails and supports: how far everything of the bridge reaches beyond the deck band
    let lo = Infinity, hi = -Infinity;
    for (const p of r.placed) {
      const b = bbox(p.img);
      lo = Math.min(lo, (ew ? p.y + b.y0 : p.x + b.x0));
      hi = Math.max(hi, (ew ? p.y + b.y1 : p.x + b.x1) + 1);
      assert.ok(p.img.w <= (ew ? T : 2 * SIDE_MAX + T) && p.img.h <= (ew ? ABOVE_MAX + T + BELOW_MAX : T));
      if (p.layer === 'front') assert.equal(p.y + p.sortY, (p.ty + 1) * T, `${p.id}: front layer sorts at its tile's bottom edge, in front of a villager standing on the deck`);
    }
    const before = rb0 - lo, after = hi - rb1;
    assert.ok(before >= 0 && after >= 0);
    if (ew) { assert.ok(before <= ABOVE_MAX, `rail rises ${before}px above the deck`); assert.ok(after <= BELOW_MAX, `bridge hangs ${after}px below the deck`); }
    else { assert.ok(before <= SIDE_MAX, `left rail ${before}px outside the deck`); assert.ok(after <= SIDE_MAX, `right rail ${after}px outside the deck`); }
  });
}
