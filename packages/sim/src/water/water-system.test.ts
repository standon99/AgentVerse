import { describe, expect, it } from 'vitest';
import { WaterSystem, diffWater, OFF_MAP, type WaterField, type WaterTerrain } from './water-system.js';

/**
 * A hand-drawn map. Each row is a string of single-digit elevations; `S` marks a spring and `D`
 * a dam, each standing on the elevation given at the same place in `heights`.
 */
class SketchTerrain implements WaterTerrain {
  readonly width: number;
  readonly height: number;
  private readonly elevation: number[];
  readonly springs = new Set<number>();
  readonly dams = new Set<number>();

  constructor(heights: readonly string[], marks: readonly string[] = []) {
    this.height = heights.length;
    this.width = heights[0]?.length ?? 0;
    this.elevation = heights.flatMap((row) => [...row].map(Number));
    marks.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === 'S') this.springs.add(y * this.width + x);
        if (ch === 'D') this.dams.add(y * this.width + x);
      }),
    );
  }

  elevationAt(i: number): number {
    return this.elevation[i] as number;
  }
  blocksWaterAt(i: number): boolean {
    return this.dams.has(i);
  }
  isSpringAt(i: number): boolean {
    return this.springs.has(i);
  }
  at(x: number, y: number): number {
    return y * this.width + x;
  }
  dam(x: number, y: number): this {
    this.dams.add(this.at(x, y));
    return this;
  }
  undam(x: number, y: number): this {
    this.dams.delete(this.at(x, y));
    return this;
  }
}

/** Renders depths as a picture: `.` dry, `#` dam, digits for depth. Easier to read in a failure. */
function picture(t: SketchTerrain, field: WaterField): string[] {
  const rows: string[] = [];
  for (let y = 0; y < t.height; y++) {
    let row = '';
    for (let x = 0; x < t.width; x++) {
      const i = t.at(x, y);
      row += t.dams.has(i) ? '#' : field.depth[i] === 0 ? '.' : String(Math.min(9, field.depth[i] as number));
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

  it('a dam at the fork sends the water down the other branch and dries the old one', () => {
    const t = new SketchTerrain(FORK, FORK_MARKS).dam(4, 3);
    const before = water.compute(new SketchTerrain(FORK, FORK_MARKS));
    const after = water.compute(t);
    expect(picture(t, after)).toEqual([
      '...........',
      '.....1.....',
      '.....1.....',
      '....#111...',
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

  it('a dam in the gorge floods the valley into a pond that overflows at the lowest rim', () => {
    const t = new SketchTerrain(VALLEY, VALLEY_MARKS).dam(4, 7);
    const field = water.compute(t);
    expect(picture(t, field)).toEqual([
      '.........',
      '....1....',
      '....1....',
      '....1....',
      '...111111',
      '...222...',
      '...333...',
      '....#....',
      '.........',
      '.........',
    ]);
    // The pond is standing water; the overflow leaves through the notch and off the east edge.
    expect(field.standing[t.at(4, 6)]).toBe(1);
    expect(field.flowsTo[t.at(8, 4)]).toBe(OFF_MAP);
  });

  it('removing the dam restores the original course exactly', () => {
    const t = new SketchTerrain(VALLEY, VALLEY_MARKS);
    const original = water.compute(t);
    t.dam(4, 7);
    water.compute(t);
    t.undam(4, 7);
    const restored = water.compute(t);
    expect(diffWater(original.depth, restored.depth, t.width)).toEqual([]);
  });

  it('a spring walled in by dams fills its enclosure and nothing else', () => {
    const t = new SketchTerrain(['99999', '91119', '91119', '91119', '99999'], ['', '', '..S']);
    for (const [x, y] of [[0, 2], [1, 1], [2, 1], [3, 1], [1, 3], [2, 3], [3, 3], [1, 2], [3, 2]] as const) t.dam(x, y);
    const field = water.compute(t);
    expect(picture(t, field)).toEqual(['.....', '.###.', '##1#.', '.###.', '.....']);
  });

  it('there is no water without a spring', () => {
    const t = new SketchTerrain(VALLEY);
    expect(water.compute(t).depth.every((d) => d === 0)).toBe(true);
  });
});
