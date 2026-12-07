import { describe, expect, it } from 'vitest';
import { World } from './world.js';
import { runUntil, sketchWorld } from './testing/sketch-world.js';

const MINUTE = 60_000;
const HOURS = 4;
/** Wooden pieces placed one after another while there is demand: wood 6, 4, 6, 2. */
const WOODEN_PIECES = ['wagon', 'cart', 'wagon', 'bench'] as const;
/** How many placed pieces may be waiting to be built at once: each is placed once the one before is done. */
const OPEN_AT_A_TIME = 1;

interface ForestRun {
  readonly start: number;
  readonly end: number;
  readonly lowest: number;
  readonly highest: number;
  /** Per simulated minute: trees (all stages) and stumps. */
  readonly samples: readonly { readonly minute: number; readonly trees: number; readonly stumps: number }[];
  readonly largestStumpShare: number;
  readonly largestStumpCount: number;
  /** The longest any stump stood, from felling to sprouting or rotting (or to the end of the run). */
  readonly oldestStumpMs: number;
  readonly piecesPlaced: number;
  readonly piecesBuilt: number;
  readonly fells: number;
  readonly plantings: number;
  readonly turnedDown: number;
  readonly sitesOpenAtEnd: number;
}

/** Runs a generated world with 30 villagers on scripted life, optionally with a steady demand for wood. */
function runForest(seed: string, demand: boolean): ForestRun {
  const world = World.generate({ seed, villagerCount: 30 });
  const start = world.forest().trees;
  const bornAt = new Map<string, number>();
  let stumps = 0;
  let oldest = 0;
  let openSites = 0;
  let piecesPlaced = 0;
  let piecesBuilt = 0;
  let fells = 0;
  let plantings = 0;
  let turnedDown = 0;
  world.on((e) => {
    if (e.type === 'featureChanged') {
      if (e.after?.kind === 'stump' && e.before?.kind !== 'stump') {
        stumps++;
        bornAt.set(e.after.id, e.timeMs);
      }
      if (e.before?.kind === 'stump' && e.after?.kind !== 'stump') {
        stumps--;
        oldest = Math.max(oldest, e.timeMs - (bornAt.get(e.before.id) ?? e.timeMs));
        bornAt.delete(e.before.id);
      }
    }
    if (e.type === 'placementAccepted') openSites += e.siteIds.length;
    if (e.type === 'siteCompleted' || e.type === 'siteCancelled') openSites--;
    if (e.type === 'siteCompleted') piecesBuilt++;
    if (e.type === 'actionFinished' && e.actionId === 'chop_tree') fells++;
    if (e.type === 'actionFinished' && e.actionId === 'plant_sapling') plantings++;
  });
  const samples: { minute: number; trees: number; stumps: number }[] = [];
  let lowest = start;
  let highest = start;
  let next = 0;
  for (let second = 1; second <= HOURS * 60 * 60; second++) {
    world.step(1000);
    if (second % 60 !== 0) continue;
    const minute = second / 60;
    const trees = world.forest().trees;
    lowest = Math.min(lowest, trees);
    highest = Math.max(highest, trees);
    samples.push({ minute, trees, stumps });
    for (const born of bornAt.values()) oldest = Math.max(oldest, world.clock.timeMs - born);
    // Demand: wooden pieces go up one after another, a few waiting at a time, near whoever is handy.
    const villagers = world.villagers();
    for (let tries = 0; demand && openSites < OPEN_AT_A_TIME && tries < villagers.length; tries++) {
      const v = villagers[(next + tries) % villagers.length];
      const piece = WOODEN_PIECES[piecesPlaced % WOODEN_PIECES.length];
      if (v === undefined || piece === undefined) break;
      if (world.place({ placeable: piece, near: { x: v.x, y: v.y }, source: 'director' }).accepted) {
        piecesPlaced++;
        next = (next + tries + 1) % villagers.length;
        tries = -1;
        continue;
      }
      turnedDown++;
    }
  }
  const end = world.forest().trees;
  const shares = samples.slice(1).map((s) => s.stumps / s.trees);
  return {
    start,
    end,
    lowest,
    highest,
    samples,
    largestStumpShare: Math.max(...shares),
    largestStumpCount: Math.max(...samples.map((s) => s.stumps)),
    oldestStumpMs: oldest,
    piecesPlaced,
    piecesBuilt,
    fells,
    plantings,
    turnedDown,
    sitesOpenAtEnd: openSites,
  };
}

function describeRun(run: ForestRun): string {
  return `start ${run.start}, end ${run.end}, lowest ${run.lowest}, highest ${run.highest}, largest stump count ${run.largestStumpCount} (${(run.largestStumpShare * 100).toFixed(2)}% of trees), oldest stump ${(run.oldestStumpMs / 1000).toFixed(0)} s, pieces placed ${run.piecesPlaced} built ${run.piecesBuilt}, fells ${run.fells}, plantings ${run.plantings}, placements turned down ${run.turnedDown}, sites open at end ${run.sitesOpenAtEnd}`;
}

describe('choosing and replacing trees', () => {
  it.each(['autonomy', 'user', 'director'] as const)('replants as the same villager?s next act after a %s chop', (source) => {
    const world = sketchWorld({ rows: ['.........', '....T....', '.........'], villagers: { mia: [3, 1] } });
    const finished: string[] = [];
    world.on((event) => {
      if (event.type === 'actionFinished' && event.villagerId === 'mia') finished.push(event.actionId);
    });
    expect(world.submitIntent({ villagerId: 'mia', source, actionId: 'chop_tree' })).toMatchObject({ accepted: true });
    runUntil(world, () => finished.length === 2);
    expect(finished).toEqual(['chop_tree', 'plant_sapling']);
    expect(world.map.featureAt(4, 0)).toMatchObject({ kind: 'sapling', variant: expect.any(Number) });
    expect(world.map.featureAt(4, 1)?.kind).toBe('stump');
  });

  it('thins a mature stand before felling a closer lone tree', () => {
    const rows = ['................', '.T.........TTT..', '................'];
    const world = sketchWorld({ rows, villagers: { mia: [1, 2] } });
    expect(world.submitIntent({ villagerId: 'mia', source: 'autonomy', actionId: 'chop_tree' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.features().some((feature) => feature.kind === 'stump'));
    expect(world.map.featureAt(11, 1)?.kind).toBe('stump');
    expect(world.map.featureAt(1, 1)?.kind).toBe('tree');
  });

  it('skips planting when every other tile is unsuitable', () => {
    const world = sketchWorld({ rows: ['^^^', '^T^', '^^^'], villagers: { mia: [0, 1] } });
    expect(world.submitIntent({ villagerId: 'mia', source: 'director', actionId: 'chop_tree' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.forest().trees).toBe(0);
    expect(world.map.featureAt(1, 1)?.kind).toBe('stump');
  });
});

describe('the forest comes back (long runs)', () => {
  it('keeps at least 80% of its trees through four hours of steady demand for wood', { timeout: 120_000 }, () => {
    const run = runForest('forest-demand', true);
    const note = describeRun(run);
    expect(run.piecesBuilt, note).toBeGreaterThan(10);
    expect(run.fells, note).toBeGreaterThan(0);
    expect(run.highest, note).toBeLessThanOrEqual(run.start);
    expect(run.end, note).toBeGreaterThanOrEqual(run.start * 0.8);
    expect(run.largestStumpShare, note).toBeLessThan(0.05);
    expect(run.oldestStumpMs, note).toBeLessThanOrEqual(3 * MINUTE);
  });

  it('stays within 5% of its size over four hours when nobody needs wood', { timeout: 120_000 }, () => {
    const run = runForest('forest-quiet', false);
    const note = describeRun(run);
    expect(run.lowest, note).toBeGreaterThanOrEqual(run.start * 0.95);
    expect(run.highest, note).toBeLessThanOrEqual(run.start);
    expect(run.largestStumpShare, note).toBeLessThan(0.05);
    expect(run.oldestStumpMs, note).toBeLessThanOrEqual(3 * MINUTE);
  });
});
