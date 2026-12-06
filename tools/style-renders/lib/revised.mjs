// Read ElizaWy's "LPC Revised" pack: per-folder Credits.txt files and the
// layered character sheets (64px frames, rows n,w,s,e; one PNG per animation,
// colour variants in sub-folders).
import fs from 'node:fs';
import path from 'node:path';
import { load, Img } from './img.mjs';

const DIR_ROW = { n: 0, w: 1, s: 2, e: 3 };

export function parseCredits(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const lines = text.split('\n');
  const entries = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^-{3,}\s*$/.test(lines[i + 1]) && lines[i].trim() && !/^-/.test(lines[i])) {
      const e = { name: lines[i].trim(), artists: '', licence: '', sources: [], details: '' };
      let j = i + 2;
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (j + 1 < lines.length && /^-{3,}\s*$/.test(lines[j + 1]) && l.trim() && !/^\s/.test(l)) break;
        if (/^---/.test(l)) break;
        const m = l.match(/^\s*(ARTIST\(S\)|LICENSE|SOURCE|DETAILS|NOTE|NOTES|ASSETS USED):\s*(.*)$/);
        if (m) {
          if (m[1] === 'ARTIST(S)') e.artists = m[2].trim();
          else if (m[1] === 'LICENSE') e.licence = m[2].trim();
          else if (m[1] === 'SOURCE') e.sources.push(m[2].trim());
          else if (m[1] === 'DETAILS' && m[2].trim()) e.details = m[2].trim();
        }
      }
      entries.push(e);
      i = j - 1;
    }
  }
  return entries;
}

export class Revised {
  constructor(root) {
    this.root = path.resolve(root);
    this.used = new Map();
    this.creditCache = new Map();
  }
  p(...parts) {
    return path.join(this.root, ...parts);
  }
  img(rel, entryName) {
    const file = this.p(rel);
    this.record(file, entryName);
    return load(file);
  }
  creditsFor(dir) {
    if (!this.creditCache.has(dir)) {
      const f = path.join(dir, 'Credits.txt');
      this.creditCache.set(dir, fs.existsSync(f) ? { file: f, entries: parseCredits(f) } : null);
    }
    return this.creditCache.get(dir);
  }
  // Find the credit entry for a file: walk up to the nearest Credits.txt and
  // match an entry by explicit name or by any path segment.
  record(file, entryName) {
    const rel = path.relative(this.root, file).replace(/\\/g, '/');
    const segs = rel.split('/');
    let dir = path.dirname(file);
    while (dir.length >= this.root.length) {
      const c = this.creditsFor(dir);
      if (c) {
        // "Body 01 - Feminine, Thin" folder <-> "Body - Feminine, Thin" entry,
        // "Head 01 - Feminine" <-> "Adult Head - Feminine", "Rope Bridge A (rails, no rails)".
        const norm = (s) => s.toLowerCase().replace(/\.png$/, '').replace(/\s*\(.*?\)\s*/g, '').replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
        const same = (a, b) => a === b || a.endsWith(' ' + b);
        let e = null;
        if (entryName) e = c.entries.find((x) => norm(x.name) === norm(entryName));
        if (!e) e = c.entries.find((x) => segs.some((s) => same(norm(x.name), norm(s))));
        if (e || dir === this.root) {
          const top = path.relative(this.root, c.file).replace(/\\/g, '/');
          this.used.set(rel, e
            ? { entry: e.name, artists: e.artists, licence: e.licence, sources: e.sources, details: e.details, creditsFile: top }
            : { entry: '(no per-file entry; pack-wide statement)', artists: 'not itemised; pack contributors per top-level Credits.txt: Eliza Wyatt (DeathsDarling), Lanea Zimmerman (Sharm), Stephen Challener (Redshrike), Johannes Sjölund (Wulax), BlueCarrot16, BenCreating, Durrani, YuriNikolai, Craftpix.net', licence: 'OGA-BY 3.0 (pack-wide)', sources: [], creditsFile: top });
          return;
        }
      }
      if (dir === this.root) break;
      dir = path.dirname(dir);
    }
    throw new Error(`No credit found for ${rel}`);
  }
}

// Character spec: ordered layers [folder, colour|null]; folder is relative to Characters/.
// anim: file stem e.g. 'Idle', 'Walk', 'Sitting', 'Legacy - Swing'.
export function composeRevised(rv, layers, anim, dir, col, base = 'Characters') {
  const out = new Img(64, 64);
  for (const [folder, colour] of layers) {
    const rel = colour ? path.join(base, folder, colour, `${anim}.png`) : path.join(base, folder, `${anim}.png`);
    if (!fs.existsSync(rv.p(rel))) throw new Error(`LPC Revised has no ${anim} for ${folder}${colour ? ` (${colour})` : ''}`);
    const src = rv.img(rel);
    out.draw(src, col * 64, DIR_ROW[dir] * 64, 64, 64, 0, 0);
  }
  return out;
}
