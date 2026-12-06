import { describe, expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';
import { Pathfinder, type Walkability } from './pathfinder.js';

/** `#` blocked, `~` slow (cost 2.5), anything else cost 1. */
class SketchMap implements Walkability {
  readonly width: number;
  readonly height: number;
  private readonly rows: readonly string[];
  constructor(rows: readonly string[]) {
    this.rows = rows;
    this.height = rows.length;
    this.width = rows[0]?.length ?? 0;
  }
  costAt(x: number, y: number): number {
    const ch = this.rows[y]?.[x];
    if (ch === undefined || ch === '#') return Infinity;
    return ch === '~' ? 2.5 : 1;
  }
}

const show = (rows: readonly string[], path: readonly { x: number; y: number }[] | null): string[] => {
  const grid = rows.map((r) => [...r]);
  for (const p of path ?? []) (grid[p.y] as string[])[p.x] = '*';
  return grid.map((r) => r.join(''));
};

describe('Pathfinder', () => {
  it('walks straight and diagonally on open ground', () => {
    const rows = ['.....', '.....', '.....'];
    const path = new Pathfinder(new SketchMap(rows)).findPath({ x: 0, y: 0 }, [{ x: 4, y: 2 }]);
    expect(path).toHaveLength(4);
    expect(path?.at(-1)).toEqual({ x: 4, y: 2 });
  });

  it('goes around obstacles', () => {
    const rows = ['..#..', '..#..', '.....'];
    const path = new Pathfinder(new SketchMap(rows)).findPath({ x: 0, y: 0 }, [{ x: 4, y: 0 }]);
    // Passing under the block takes a straight step at each end: diagonals past its corners are not allowed.
    expect(show(rows, path)).toEqual(['..#.*', '.*#*.', '.***.']);
  });

  it('never cuts a corner between two blocked tiles or past one', () => {
    const rows = ['.#', '#.'];
    expect(new Pathfinder(new SketchMap(rows)).findPath({ x: 0, y: 0 }, [{ x: 1, y: 1 }])).toBeNull();
    const rows2 = ['.#.', '...'];
    const path = new Pathfinder(new SketchMap(rows2)).findPath({ x: 0, y: 0 }, [{ x: 2, y: 0 }]);
    // Down, along, and up: never diagonally past the block's corner.
    expect(show(rows2, path)).toEqual(['.#*', '***']);
  });

  it('prefers a longer dry detour to wading when it is cheaper, but wades when it must', () => {
    const detour = ['..~..', '.....'];
    const p1 = new Pathfinder(new SketchMap(detour)).findPath({ x: 0, y: 0 }, [{ x: 4, y: 0 }]);
    expect(p1?.some((p) => p.x === 2 && p.y === 0)).toBe(false);
    const ford = ['#~#', '.~.', '#~#'];
    const p2 = new Pathfinder(new SketchMap(ford)).findPath({ x: 0, y: 1 }, [{ x: 2, y: 1 }]);
    expect(p2).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }]);
  });

  it('returns null when no goal can be reached, and [] when already there', () => {
    const rows = ['.#.', '.#.', '.#.'];
    const pf = new Pathfinder(new SketchMap(rows));
    expect(pf.findPath({ x: 0, y: 0 }, [{ x: 2, y: 2 }])).toBeNull();
    expect(pf.findPath({ x: 0, y: 0 }, [{ x: 0, y: 0 }])).toEqual([]);
    expect(pf.findPath({ x: 0, y: 0 }, [])).toBeNull();
  });

  it('heads for the nearest of several goals and may start on a blocked tile', () => {
    const rows = ['#....', '.....'];
    const path = new Pathfinder(new SketchMap(rows)).findPath({ x: 0, y: 0 }, [{ x: 4, y: 1 }, { x: 1, y: 0 }]);
    expect(path).toEqual([{ x: 1, y: 0 }]);
  });

  it('treats trees, rocks and water of any depth as obstacles in a real world; a bridge crosses', () => {
    const world = sketchWorld({
      rows: ['........', '.S......', '........', 'TTTTTT..', '........'],
      elevation: ['99999999', '99876543', '99999999', '99999999', '99999999'],
      villagers: { mia: [0, 4] },
    });
    // The stream along row 1 cannot be waded; the tree line forces a walk round x 6, and the
    // only way over the stream is round its source at x 0.
    expect(world.map.waterAt(4, 1)).toBe(1);
    const steps: { x: number; y: number }[] = [];
    world.on((e) => {
      if (e.type === 'movementPlanned') steps.push(...e.steps);
    });
    const r = world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 3, y: 0 }, source: 'user' });
    expect(r.accepted).toBe(true);
    world.step(60_000);
    expect(world.villager('mia')).toMatchObject({ x: 3, y: 0 });
    expect(steps.some((s) => s.y === 3 && s.x < 6)).toBe(false);
    expect(steps.every((s) => world.map.waterAt(s.x, s.y) === 0)).toBe(true);
    // Block the way round the source; only a bridge then gets her back.
    world.applyUserEdit({ type: 'placeFeature', x: 0, y: 1, kind: 'rock' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 4, y: 4 }, source: 'user' })).toMatchObject({ accepted: false, code: 'unreachable' });
    world.applyUserEdit({ type: 'placeFeature', x: 4, y: 1, kind: 'bridge' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 4, y: 4 }, source: 'user' })).toMatchObject({ accepted: true });
    world.step(60_000);
    expect(world.villager('mia')).toMatchObject({ x: 4, y: 4 });
    expect(world.map.waterAt(4, 1)).toBe(1);
  });
});
