import { VILLAGE_CENTRE_REF, type Point } from '@agentverse/sim';
import { describePlacement, type PlanPlacement } from '../plan.js';
import type { InstructionView, PlanSituation } from './director-model.js';

/** One thing to place as part of a building instruction, and when it may be placed. */
interface BuildStep {
  readonly place: string;
  /** How many to have built. */
  readonly count: number;
  /** Ways to say where, tried in order until one is not refused. */
  readonly where: readonly Where[];
  /** Placed only once this much is built (a fence around the farm needs the farm). */
  readonly after?: { readonly key: string; readonly count: number };
}

type Where =
  | { readonly near: Anchor }
  | { readonly from: Anchor; readonly to: Anchor }
  | { readonly around: Anchor };

/** A landmark named outright, or the nearest landmark of a kind to the instruction's anchor, or a villager. */
type Anchor = { readonly landmark: string } | { readonly kind: string } | { readonly villager: true } | { readonly centre: true };

/** Words to placeable ids; first match wins. Data, so new stock kinds are one line. */
const NOUNS: readonly (readonly [RegExp, string])[] = [
  [/\b(roads?|paths?|streets?)\b/, 'road'],
  [/\bbridges?\b/, 'bridge'],
  [/\bwalls?\b/, 'wall'],
  [/\bfences?\b/, 'fence'],
  [/\bgates?\b/, 'gate'],
  [/\b(farms?|fields?|plots?)\b/, 'farm_plot'],
  [/\bcourtyard houses?\b/, 'courtyard_house'],
  [/\btown ?houses?\b/, 'townhouse'],
  [/\bcottages?\b/, 'cottage'],
  [/\bhouses?\b/, 'house'],
  [/\b(huts?|homes?)\b/, 'hut'],
  [/\bstorehouses?\b|\bstores?\b|\bgranar(y|ies)\b/, 'storehouse'],
  [/\bwells?\b/, 'well'],
  [/\bmarkets?( stalls?)?\b|\bstalls?\b/, 'market_stall'],
  [/\b(lamps?|lamp posts?|lights?)\b/, 'lamp_post'],
  [/\bquarr(y|ies)\b/, 'quarry'],
  [/\bmines?\b/, 'mine'],
  [/\bshops?\b/, 'shop'],
  [/\b(taverns?|inns?|pubs?)\b/, 'tavern'],
  [/\bworkshops?\b/, 'workshop'],
  [/\b(watch ?towers?|lookouts?)\b/, 'watchtower'],
  [/\b(stone keeps?|keeps?|castles?|forts?|fortress(es)?)\b/, 'stone_keep'],
  [/\bfountains?\b/, 'fountain'],
  [/\bstatues?\b/, 'statue'],
  [/\bbench(es)?\b/, 'bench'],
  [/\b(campfires?|bonfires?)\b/, 'campfire'],
  [/\b(sign ?posts?|signs?)\b/, 'signpost'],
  [/\bbarrels?\b/, 'barrel'],
  [/\bcrates?\b/, 'crate'],
  [/\b(?:grain )?sacks?\b/, 'sacks'],
  [/\bwood ?piles?\b/, 'woodpile'],
  [/\b(?:flower )?planters?\b/, 'flower_planter'],
  [/\bscare ?crows?\b/, 'scarecrow'],
  [/\bhay ?(bales?|stacks?)\b/, 'hay_bale'],
  [/\b(carts?|handcarts?)\b/, 'cart'],
  [/\bwagons?\b/, 'wagon'],
  [/\b(row ?boats?|boats?)\b/, 'rowboat'],
  // Animals: put near a place; "some" or a plural means a few.
  [/\b(chickens?|hens?)\b/, 'chicken'],
  [/\b(sheep|lambs?)\b/, 'sheep'],
  [/\b(cows?|cattle)\b/, 'cow'],
  [/\b(dogs?|puppy|puppies)\b/, 'dog'],
  [/\b(cats?|kittens?)\b/, 'cat'],
  [/\b(ducks?|ducklings?)\b/, 'duck'],
];

/** Animals are placed near a place, and "some" or a plural means a few. */
const ANIMALS = new Set(['chicken', 'sheep', 'cow', 'dog', 'cat', 'duck']);
const FEW = 3;

const KIND_WORDS: readonly (readonly [RegExp, string])[] = [
  [/\b(stream|river|creek|brook|bridge)\b/, 'stream'],
  [/\blake\b/, 'lake'],
  [/\bpond\b/, 'pond'],
  [/\b(forest|woods)\b/, 'forest'],
  [/\b(farm|fields?)\b/, 'farm'],
  [/\b(town|village|houses|hamlet)\b/, 'town'],
  [/\bclearing|meadow\b/, 'clearing'],
  [/\b(rocks|quarry)\b/, 'rocks'],
  [/\bspring\b/, 'spring'],
];

const NUMBERS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** Instructions about building: "build a road from town_1 to forest_2", "a farming village by the stream". */
export function readBuildInstruction(text: string, s: PlanSituation): BuildStep[] | null {
  const lower = text.toLowerCase();
  if (!/\b(build|make|lay|put|place|found|start|raise|add|bridge|wall|fence|set up|create)\b/.test(lower)) return null;
  // The broad one: a whole farming village, expanded into a sensible sequence. A specific thing
  // named ("a wall around the town") wins over the broad words. "Farming" is not the farm noun.
  const specific = NOUNS.some(([re]) => re.test(lower.replace(/\bfarming\b/g, '')));
  if (!specific && /\b(village|town|hamlet|settlement)\b/.test(lower) && /\b(build|make|found|start|create|set up|raise)\b/.test(lower)) {
    const site = placeIn(lower, s) ?? { villager: true as const };
    // A bridge only where there is running water to cross.
    const bridge: BuildStep[] = s.landmarks.some((l) => l.kind === 'stream') ? [{ place: 'bridge', count: 1, where: [{ near: kindOr(site, 'stream') }] }] : [];
    return [
      ...bridge,
      { place: 'farm_plot', count: 1, where: [{ near: site }, { near: { villager: true } }] },
      { place: 'hut', count: 2, where: [{ near: site }, { near: { villager: true } }] },
      { place: 'well', count: 1, where: [{ near: site }, { near: { villager: true } }] },
      { place: 'road', count: 1, where: [{ from: { kind: 'town' }, to: { kind: 'forest' } }, { from: { kind: 'town' }, to: { kind: 'farm' } }], after: { key: 'built:hut', count: 1 } },
      { place: 'fence', count: 1, where: [{ around: { kind: 'farm' } }], after: { key: 'built:farm_plot', count: 1 } },
      // A few chickens for the farm, once it is fenced.
      { place: 'chicken', count: FEW, where: [{ near: { kind: 'farm' } }], after: { key: 'built:fence', count: 1 } },
    ];
  }
  const place = firstNoun(lower);
  if (place === undefined) return null;
  const few = /\b(some|few|several|chickens|hens|cows|dogs|cats|ducks|lambs|kittens|cattle)\b/.test(lower);
  const count = readCount(lower) ?? (ANIMALS.has(place) && few ? FEW : 1);
  const fromTo = /\bfrom\s+(?:the\s+)?([a-z_0-9]+)\s+to\s+(?:the\s+)?([a-z_0-9]+)/.exec(lower);
  if (fromTo !== null && ['road', 'wall', 'fence'].includes(place)) {
    return [{ place, count: 1, where: [{ from: anchorOf(fromTo[1] ?? '', s), to: anchorOf(fromTo[2] ?? '', s) }] }];
  }
  if (place === 'wall' || place === 'fence') {
    const around = /\baround\s+(?:the\s+)?([a-z_0-9]+)/.exec(lower);
    const target = around !== null ? anchorOf(around[1] ?? '', s) : (placeIn(lower, s) ?? { kind: 'town' });
    return [{ place, count: 1, where: [{ around: target }] }];
  }
  if (place === 'road') {
    const site = placeIn(lower, s);
    return [{ place, count: 1, where: [{ from: { kind: 'town' }, to: site ?? { kind: 'forest' } }, { from: { villager: true }, to: site ?? { kind: 'forest' } }] }];
  }
  if (place === 'bridge') return [{ place, count, where: [{ near: kindOr(placeIn(lower, s), 'stream') }] }];
  // A castle stands at the heart of the village unless a place is named.
  if (place === 'stone_keep') return [{ place, count, where: [{ near: placeIn(lower, s) ?? { kind: 'town' } }, { near: { centre: true } }] }];
  const site = placeIn(lower, s) ?? { villager: true as const };
  return [{ place, count, where: [{ near: site }, { near: { villager: true } }] }];
}

/**
 * Places what an instruction still needs, at most `budget` things. Returns whether everything it
 * asked for is built. Waits while a placed thing is being built rather than placing it again.
 */
export function planBuild(
  steps: readonly BuildStep[],
  instruction: InstructionView,
  s: PlanSituation,
  budget: number,
  rejected: ReadonlySet<string>,
): { placements: PlanPlacement[]; done: boolean; notes: string[] } {
  const placements: PlanPlacement[] = [];
  const notes: string[] = [];
  let done = true;
  // Counts per kind across this instruction's steps, so two steps of one kind share the tally.
  const wanted = new Map<string, number>();
  for (const step of steps) {
    const want = (wanted.get(step.place) ?? 0) + step.count;
    wanted.set(step.place, want);
    const built = instruction.progress[`built:${step.place}`] ?? 0;
    const placed = (instruction.progress[`place:${step.place}`] ?? 0) + placements.filter((p) => p.place === step.place).length;
    if (built >= want) continue;
    done = false;
    if (placed >= want || placements.length >= budget) continue;
    if (step.after !== undefined && (instruction.progress[step.after.key] ?? 0) < step.after.count) continue;
    for (const where of step.where) {
      const p = resolve(step.place, where, s);
      if (p === null || rejected.has(describePlacement(p))) continue;
      placements.push(p);
      notes.push(`${describePlacement(p)}.`);
      break;
    }
  }
  return { placements, done, notes };
}

function resolve(place: string, where: Where, s: PlanSituation): PlanPlacement | null {
  const ref = (a: Anchor, from?: Point): string | null => {
    if ('landmark' in a) return s.landmarks.some((l) => l.id === a.landmark) ? a.landmark : null;
    if ('villager' in a) return freeVillager(s);
    if ('centre' in a) return VILLAGE_CENTRE_REF;
    const anchor = from ?? s.villagers[0] ?? null;
    const of = s.landmarks.filter((l) => l.kind === a.kind);
    if (of.length === 0) return null;
    if (anchor === null) return of[0]?.id ?? null;
    return [...of].sort((x, y) => dist(x.center, anchor) - dist(y.center, anchor))[0]?.id ?? null;
  };
  if ('near' in where) {
    const near = ref(where.near);
    return near === null ? null : { place, near };
  }
  if ('around' in where) {
    const around = ref(where.around);
    return around === null || s.villagers.some((v) => v.id === around) ? null : { place, around };
  }
  const from = ref(where.from);
  const fromPoint = s.landmarks.find((l) => l.id === from)?.center;
  const to = ref(where.to, fromPoint);
  return from === null || to === null || from === to ? null : { place, from, to };
}

/** "by the stream", "near forest_2", "at the lake": the place the instruction names, if any. */
function placeIn(text: string, s: PlanSituation): Anchor | null {
  const id = s.landmarks.map((l) => l.id).find((l) => new RegExp(`\\b${l}\\b`).test(text));
  if (id !== undefined) return { landmark: id };
  const tail = /\b(?:by|near|next to|beside|at|along|around|in|on)\s+(?:the\s+)?(.*)$/.exec(text)?.[1] ?? '';
  const kind = KIND_WORDS.find(([re]) => re.test(tail))?.[1];
  return kind === undefined ? null : { kind };
}

function anchorOf(word: string, s: PlanSituation): Anchor {
  if (s.landmarks.some((l) => l.id === word)) return { landmark: word };
  const kind = KIND_WORDS.find(([re]) => re.test(word))?.[1];
  return kind === undefined ? { villager: true } : { kind };
}

/** The placeable named first in the text: "a watchtower near the bridge" is a watchtower. */
function firstNoun(text: string): string | undefined {
  let best: { at: number; place: string } | undefined;
  for (const [re, place] of NOUNS) {
    const at = text.search(re);
    if (at >= 0 && (best === undefined || at < best.at)) best = { at, place };
  }
  return best?.place;
}

function kindOr(a: Anchor | null, kind: string): Anchor {
  return a !== null && 'landmark' in a ? a : { kind };
}

function freeVillager(s: PlanSituation): string | null {
  return (s.villagers.find((v) => v.busy === null) ?? s.villagers[0])?.id ?? null;
}

function readCount(text: string): number | null {
  const digits = /\b(\d{1,2})\b/.exec(text.replace(/\b[a-z]+_\d+\b/g, ''));
  if (digits?.[1] !== undefined) return Number(digits[1]);
  const word = /\b(two|three|four|five|six)\b/.exec(text);
  return word?.[1] !== undefined ? (NUMBERS[word[1]] ?? null) : null;
}

function dist(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}
