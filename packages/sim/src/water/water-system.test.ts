import { describe, expect, it } from 'vitest';
import { WaterSystem, diffWater, OFF_MAP, type WaterField, type WaterTerrain } from './water-system.js';

/**
 * A hand-drawn map. Each row is a string of single-digit elevations; `S` marks a spring on the
 * elevation in `heights`. `raise` is a dam: the water sees that elevation instead of the ground.
 */
class SketchTerrain implements WaterTerrain {
  readonly width: number;
  readonly height: number;
  private readonly elevation: number[];
  private readonly raised = new Map<number, number>();
  readonly springs = new Set<number>();

  constructor(heights: readonly string[], marks: readonly string[] = []) {
    this.height = heights.length;
    this.width = heights[0]?.length ?? 0;
    this.elevation = heights.flatMap((row) => [...row].map(Number));
    marks.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === 'S') this.springs.add(y * this.width + x);
      }),
    );
  }

  elevationAt(i: number): number {
    return this.raised.get(i) ?? (this.elevation[i] as number);
  }
  isSpringAt(i: number): boolean {
    return this.springs.has(i);
  }
  at(x: number, y: number): number {
    return y * this.width + x;
  }
  /** The water sees `level` here, as a dam crest or spillway would. */
  raise(x: number, y: number, level: number): this {
    this.raised.set(this.at(x, y), level);
    return this;
  }
  unraise(x: number, y: number): this {
    this.raised.delete(this.at(x, y));
    return this;
  }
  isRaised(i: number): boolean {
    return this.raised.has(i);
  }
}

/** Renders depths as a picture: `.` dry, `^` a dry raised tile, digits for depth. */
function picture(t: SketchTerrain, field: WaterField): string[] {
  const rows: string[] = [];
  for (let y = 0; y < t.height; y++) {
    let row = '';
    for (let x = 0; x < t.width; x++) {
      const i = t.at(x, y);
      const depth = field.depth[i] as number;
      row += depth === 0 ? (t.isRaised(i) ? '^' : '.') : String(Math.min(9, depth));
    }
    rows.push(row);
  }
  return rows;
}

const water = new WaterSystem();

describe('WaterSystem on hand-made maps', () => {
  // A spring runs down a gully that forks: the left branch is lower, so water goes left.
  const FORK = [
    '99999999999',
    '99999899999',
    '99999799999',
    '99934654999',
    '99929993999',
    '99919992999',
    '99909991999',
    '99909990999',
  ];
  const FORK_MARKS = ['', '.....S'];

  it('sends a stream down the lower branch of a fork', () => {
    const t = new SketchTerrain(FORK, FORK_MARKS);
    expect(picture(t, water.compute(t))).toEqual([
      '...........',
      '.....1.....',
      '.....1.....',
      '...111.....',
      '...1.......',
      '...1.......',
      '...1.......',
      '...1.......',
    ]);
  });

  it('a crest raised at the fork sends the water down the other branch and dries the old one', () => {
    const t = new SketchTerrain(FORK, FORK_MARKS).raise(4, 3, 9);
    const before = water.compute(new SketchTerrain(FORK, FORK_MARKS));
    const after = water.compute(t);
    expect(picture(t, after)).toEqual([
      '...........',
      '.....1.....',
      '.....1.....',
      '....^111...',
      '.......1...',
      '.......1...',
      '.......1...',
      '.......1...',
    ]);
    const changes = diffWater(before.depth, after.depth, t.width);
    expect(changes.filter((c) => c.to === 0).map((c) => `${c.x},${c.y}`)).toEqual(['3,3', '4,3', '3,4', '3,5', '3,6', '3,7']);
    expect(changes.filter((c) => c.from === 0).map((c) => `${c.x},${c.y}`)).toEqual(['6,3', '7,3', '7,4', '7,5', '7,6', '7,7']);
  });

  // A valley narrowing to a gorge. A side notch at (6,4) leads to the east edge.
  const VALLEY = [
    '999999999',
    '999989999',
    '999979999',
    '999767999',
    '999555654',
    '999444999',
    '999333999',
    '999929999',
    '999919999',
    '999909999',
  ];
  const VALLEY_MARKS = ['', '....S'];

  it('runs straight down an undammed valley', () => {
    const t = new SketchTerrain(VALLEY, VALLEY_MARKS);
    expect(picture(t, water.compute(t))).toEqual([
      '.........',
      '....1....',
      '....1....',
      '....1....',
      '....1....',
      '....1....',
      '....1....',
      '....1....',
      '....1....',
      '....1....',
    ]);
  });

  // Banks at 6, bed at 2. A dam of crest 4 with a spillway at 3 holds a lake and lets the stream out.
  const LAKE = [
    '99999999999',
    '99999899999',
    '99982228999',
    '99982228999',
    '99982228999',
    '99963236999',
    '99999299999',
    '99999199999',
    '99999199999',
    '99999199999',
  ];
  const LAKE_MARKS = ['', '.....S'];

  it('a dam across a valley holds a lake at the spillway and the stream runs on below it', () => {
    const t = new SketchTerrain(LAKE, LAKE_MARKS);
    // Crest 4 on the banks of the bed; the spillway, over the bed, is one level lower.
    t.raise(3, 5, 6).raise(4, 5, 4).raise(5, 5, 3).raise(6, 5, 4).raise(7, 5, 6);
    const field = water.compute(t);
    expect(picture(t, field), picture(t, field).join('\n')).toEqual([
      '...........',
      '.....1.....',
      '....111....',
      '....111....',
      '....111....',
      '...^^1^^...',
      '.....1.....',
      '.....1.....',
      '.....1.....',
      '.....1.....',
    ]);
    // The lake stands at the spillway's level: floor 2 under water face 3 is depth 1, standing.
    expect(field.standing[t.at(4, 3)]).toBe(1);
    expect(field.depth[t.at(5, 5)]).toBe(1);
    expect(field.standing[t.at(5, 5)]).toBe(0);
    expect(field.depth[t.at(4, 5)]).toBe(0);
    let c = t.at(5, 5);
    let steps = 0;
    while (c !== OFF_MAP && steps <= t.width * t.height) {
      c = field.flowsTo[c] as number;
      steps++;
    }
    expect(c).toBe(OFF_MAP);
  });

  it('without a tie into high ground the water steps round the end of the dam', () => {
    // A low path runs past the west end and out to the edge. The dam does not close it.
    const open = [
      '99999999999',
      '99999899999',
      '99982228999',
      '99982228999',
      '99222228999',
      '99222222999',
      '99222222999',
      '99222222999',
      '99222222999',
      '99222222999',
    ];
    const t = new SketchTerrain(open, LAKE_MARKS);
    t.raise(4, 5, 4).raise(5, 5, 3).raise(6, 5, 4);
    const field = water.compute(t);
    expect(field.depth[t.at(3, 5)], picture(t, field).join('\n')).toBeGreaterThan(0);
    expect(field.standing[t.at(5, 3)]).toBe(0);
    expect(field.depth[t.at(5, 5)]).toBe(0);
  });

  it('breaching the dam drains the lake', () => {
    const t = new SketchTerrain(LAKE, LAKE_MARKS);
    t.raise(3, 5, 6).raise(4, 5, 4).raise(5, 5, 3).raise(6, 5, 4).raise(7, 5, 6);
    const held = water.compute(t);
    expect(held.standing[t.at(5, 3)]).toBe(1);
    // The gap is the bed itself, lower than the spillway, so the lake cannot stay.
    t.unraise(5, 5);
    const breached = water.compute(t);
    expect(breached.standing[t.at(5, 3)], picture(t, breached).join('\n')).toBe(0);
    expect(breached.depth[t.at(5, 5)]).toBeGreaterThan(0);
  });

  it('removing the dam restores the original course exactly', () => {
    const t = new SketchTerrain(LAKE, LAKE_MARKS);
    const original = water.compute(t);
    t.raise(3, 5, 6).raise(4, 5, 4).raise(5, 5, 3).raise(6, 5, 4).raise(7, 5, 6);
    water.compute(t);
    t.unraise(3, 5).unraise(4, 5).unraise(5, 5).unraise(6, 5).unraise(7, 5);
    const restored = water.compute(t);
    expect(diffWater(original.depth, restored.depth, t.width)).toEqual([]);
  });

  it('a ring of crests with one spillway fills to the spillway and spills, and the course leaves the map', () => {
    const t = new SketchTerrain(['9999999', '9922299', '9921299', '9922299', '9991199', '9991199'], ['', '', '...S']);
    t.raise(2, 3, 6).raise(3, 3, 3).raise(4, 3, 6);
    const field = water.compute(t);
    expect(field.standing[t.at(3, 2)], picture(t, field).join('\n')).toBe(1);
    expect(field.depth[t.at(3, 2)]).toBe(2);
    expect(field.depth[t.at(3, 3)]).toBe(1);
    expect(field.standing[t.at(3, 3)]).toBe(0);
    let c = t.at(3, 2);
    let steps = 0;
    while (c !== OFF_MAP && steps <= t.width * t.height) {
      c = field.flowsTo[c] as number;
      steps++;
    }
    expect(c).toBe(OFF_MAP);
  });

  it('there is no water without a spring', () => {
    const t = new SketchTerrain(VALLEY);
    expect(water.compute(t).depth.every((d) => d === 0)).toBe(true);
  });
});
