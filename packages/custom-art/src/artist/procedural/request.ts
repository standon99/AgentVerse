import type { Footprint } from '../../kit/conventions.js';
import type { Archetype, Style } from './archetype.js';
import { COLOUR_WORDS, MATERIAL_WORDS, type ClothName, type MaterialName } from './materials.js';

/** How the archetype was found: named outright, a related word, a near spelling, or nothing matched. */
export type MatchKind = 'named' | 'related' | 'similar' | 'default';

export interface ParsedRequest {
  readonly archetype: Archetype;
  readonly match: MatchKind;
  /** The word that decided it, if any. */
  readonly word?: string;
  readonly style: Style;
  /** A footprint written in the request ("2x2", "3 by 3"). */
  readonly footprint?: Footprint;
}

const SMALL = new Set(['small', 'little', 'tiny', 'mini', 'short', 'low', 'wee']);
const BIG = new Set(['big', 'large', 'huge', 'grand', 'giant', 'great', 'tall', 'massive', 'enormous', 'towering', 'mighty']);

/** Words of a request, lower case, with "light blue" kept together and footprints like "2x2" as one token. */
export function tokenize(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/light[\s-]+blue/g, 'light_blue')
      .match(/\d+\s*(?:x|by)\s*\d+|[a-z_]+/g) ?? []
  );
}

function singular(word: string): string[] {
  const out = [word];
  if (word.endsWith('ies') && word.length > 4) out.push(`${word.slice(0, -3)}y`);
  if (word.endsWith('es') && word.length > 4) out.push(word.slice(0, -2));
  if (word.endsWith('s') && word.length > 3) out.push(word.slice(0, -1));
  return out;
}

function names(arch: Archetype, word: string, list: 'keywords' | 'related'): boolean {
  return singular(word).some((w) => arch[list].includes(w));
}

/**
 * Reads a short request ("a red flag on a stone tower") into an archetype and a style. The main
 * thing is the highest-ranked archetype named (the tower); colour and material words bind to the
 * next thing named after them ("red" to the flag, "stone" to the tower), and a flag named beside
 * a bigger thing becomes that thing's flag.
 */
export function parseRequest(text: string, archetypes: readonly Archetype[], fallback: Archetype): ParsedRequest {
  const tokens = tokenize(text);
  const words = new Set<string>();
  for (const t of tokens) for (const w of singular(t)) words.add(w);

  let footprint: Footprint | undefined;
  for (const t of tokens) {
    const m = /^(\d+)\s*(?:x|by)\s*(\d+)$/.exec(t);
    if (m !== null) footprint = { w: Number(m[1]), h: Number(m[2]) };
  }
  // "3 by 3" arrives as separate tokens only when spaced oddly; handle "N by N" across tokens too.
  const joined = text.toLowerCase().match(/(\d+)\s+by\s+(\d+)/);
  if (footprint === undefined && joined !== null) footprint = { w: Number(joined[1]), h: Number(joined[2]) };

  const hits: { arch: Archetype; at: number; word: string }[] = [];
  tokens.forEach((t, at) => {
    for (const arch of archetypes) if (names(arch, t, 'keywords')) hits.push({ arch, at, word: t });
  });

  let main: Archetype;
  let match: MatchKind;
  let word: string | undefined;
  const best = [...hits].sort((a, b) => b.arch.rank - a.arch.rank || a.at - b.at)[0];
  if (best !== undefined) {
    main = best.arch;
    match = 'named';
    word = best.word;
  } else {
    const related = relatedMatch(tokens, archetypes) ?? similarMatch(tokens, archetypes);
    if (related !== undefined) {
      main = related.arch;
      match = related.kind;
      word = related.word;
    } else {
      main = fallback;
      match = 'default';
    }
  }

  // Bind colours and materials to the next named thing within a few words, else to the main thing.
  const cloths: ClothName[] = [];
  const flagCloths: ClothName[] = [];
  let material: MaterialName | undefined;
  let colourMaterial: MaterialName | undefined;
  tokens.forEach((t, at) => {
    const colour = COLOUR_WORDS[t];
    const mat = MATERIAL_WORDS[t];
    if (colour === undefined && mat === undefined) return;
    const target = hits.find((h) => h.at > at && h.at - at <= 4)?.arch ?? main;
    const toFlag = target.id === 'flag' && main.id !== 'flag';
    if (colour !== undefined) {
      const list = toFlag ? flagCloths : target === main ? cloths : null;
      if (list !== null && !list.includes(colour)) list.push(colour);
    }
    if (mat !== undefined && target === main) {
      // A pure material word ("stone") beats one implied by a colour ("red" for brick).
      if (colour === undefined) material ??= mat;
      else colourMaterial ??= mat;
    }
  });
  const flagNamed = hits.some((h) => h.arch.id === 'flag') && main.id !== 'flag';
  const scale: Style['scale'] = tokens.some((t) => BIG.has(t)) ? 'big' : tokens.some((t) => SMALL.has(t)) ? 'small' : 'normal';
  // "white stone" and "dark stone" are kinds of stone: keep the more specific one.
  const chosenMaterial = material === 'stone' && (colourMaterial === 'darkStone' || colourMaterial === 'marble') ? colourMaterial : (material ?? colourMaterial);
  const style: Style = {
    words,
    cloths,
    scale,
    ...(chosenMaterial !== undefined ? { material: chosenMaterial } : {}),
    ...(flagNamed ? { flag: { cloths: flagCloths } } : {}),
  };
  return { archetype: main, match, ...(word !== undefined ? { word } : {}), style, ...(footprint !== undefined ? { footprint } : {}) };
}

function relatedMatch(tokens: readonly string[], archetypes: readonly Archetype[]): { arch: Archetype; kind: MatchKind; word: string } | undefined {
  for (const t of tokens) {
    const hit = [...archetypes].sort((a, b) => b.rank - a.rank).find((a) => names(a, t, 'related'));
    if (hit !== undefined) return { arch: hit, kind: 'related', word: t };
  }
  return undefined;
}

/** A near spelling of a keyword ("towr", "fountian"), for words of four letters or more. */
function similarMatch(tokens: readonly string[], archetypes: readonly Archetype[]): { arch: Archetype; kind: MatchKind; word: string } | undefined {
  let best: { arch: Archetype; kind: MatchKind; word: string; d: number } | undefined;
  for (const t of tokens) {
    if (t.length < 4) continue;
    const limit = t.length >= 7 ? 2 : 1;
    for (const arch of archetypes) {
      for (const k of arch.keywords) {
        const d = editDistance(t, k, limit);
        if (d <= limit && (best === undefined || d < best.d)) best = { arch, kind: 'similar', word: t, d };
      }
    }
  }
  return best === undefined ? undefined : { arch: best.arch, kind: best.kind, word: best.word };
}

/** Levenshtein distance, giving up (returning limit + 1) once it must exceed `limit`. */
export function editDistance(a: string, b: string, limit = Infinity): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length] ?? limit + 1;
}
