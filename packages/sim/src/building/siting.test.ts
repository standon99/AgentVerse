import { describe, expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';
import { assessSiting, sitingView, type SitingRequirement, type SitingRule } from './siting.js';

const world = sketchWorld({
  rows: ['........o..', '..##B##.S..', '....#......', '.o..#......', '...h.......', '......."...', '...........'],
  elevation: ['99999999999', '99999999899', '99999999799', '99999999699', '99999999599', '99999999499', '99999999399'],
});
const view = sitingView(world.map, world.kinds);
const footprint = ([x, y]: readonly [number, number]) => ({ x, y, w: 1, h: 1 });
const recommendation = (rule: SitingRule, weight = 1): SitingRequirement => ({ rule, strength: 'recommendation', weight, say: '' });

describe('siting rules', () => {
  const cases: readonly [SitingRule, readonly [number, number], readonly [number, number]][] = [
    [{ type: 'beside_road', within: 1 }, [1, 0], [0, 0]],
    [{ type: 'at_junction', within: 1 }, [4, 0], [0, 0]],
    [{ type: 'front_clear' }, [0, 2], [1, 2]],
    [{ type: 'back_clear', rows: 1 }, [0, 3], [2, 2]],
    // The hut is at 3,4: a piece just south of it would hide it, a piece just north would be hidden by it.
    [{ type: 'back_clear', rows: 1 }, [5, 5], [3, 5]],
    [{ type: 'not_hidden', rows: 2 }, [5, 2], [3, 2]],
    [{ type: 'away_from_road', atLeast: 2 }, [0, 5], [3, 3]],
    [{ type: 'near_feature', kinds: ['rock'], within: 1 }, [2, 2], [3, 2]],
    [{ type: 'near_ground', grounds: ['tilled_soil'], within: 1 }, [6, 4], [5, 4]],
    [{ type: 'near_water', within: 1 }, [7, 4], [6, 4]],
    [{ type: 'away_from_feature', kinds: ['hut'], atLeast: 2 }, [6, 5], [5, 5]],
  ];
  it.each(cases)('checks %j from the footprint', (rule, good, bad) => {
    expect(assessSiting(view, [recommendation(rule)], footprint(good)).penalty).toBe(0);
    expect(assessSiting(view, [recommendation(rule)], footprint(bad)).penalty).toBe(1);
  });

  it('counts an end as a road node, but not the middle of a straight road', () => {
    const rule = recommendation({ type: 'at_junction', within: 0 });
    expect(assessSiting(view, [rule], footprint([2, 1])).penalty).toBe(0);
    expect(assessSiting(view, [rule], footprint([3, 1])).penalty).toBe(1);
  });

  it('ignores the piece itself when testing separation', () => {
    const rule = recommendation({ type: 'away_from_feature', kinds: ['hut'], atLeast: 2 });
    expect(assessSiting(view, [rule], { x: 3, y: 4, w: 2, h: 2 }).penalty).toBe(0);
  });

  it('counts a fountain and a statue behind a piece as things its picture would hide', () => {
    const monuments = sketchWorld({ rows: ['U..N.....', '.........', '.........', '.........'] });
    const monumentView = sitingView(monuments.map, monuments.kinds);
    const rule = recommendation({ type: 'back_clear', rows: 2 });
    // The fountain covers 0,0 to 1,1; the statue stands at 3,0.
    expect(assessSiting(monumentView, [rule], footprint([0, 2])).penalty).toBe(1);
    expect(assessSiting(monumentView, [rule], footprint([1, 2])).penalty).toBe(1);
    expect(assessSiting(monumentView, [rule], footprint([3, 1])).penalty).toBe(1);
    expect(assessSiting(monumentView, [rule], footprint([5, 2])).penalty).toBe(0);
    expect(assessSiting(monumentView, [rule], footprint([4, 2])).penalty).toBe(0);
  });

  it('accepts a road or a building side for a flower planter', () => {
    const planter = world.placeables.get('flower_planter')!;
    expect(assessSiting(view, planter.siting, footprint([1, 1])).penalty).toBe(0);
    expect(assessSiting(view, planter.siting, footprint([2, 5])).penalty).toBe(0);
    expect(assessSiting(view, planter.siting, footprint([0, 6])).unmet).toEqual([planter.siting[0]]);
  });

  describe('off_doorstep', () => {
    /** The hut at 2,1 covers 2,1 to 3,2, so its doorstep is 2,3 and 3,3. A site at 5,1 has none. */
    function penaltyAt(f: { x: number; y: number; w: number; h: number }): number {
      const street = sketchWorld({ rows: ['.......', '..h....', '.......', '.......', '.......'], mode: 'survival' });
      expect(street.place({ placeable: 'hut', at: { x: 5, y: 1 }, source: 'director' })).toMatchObject({ accepted: true });
      return assessSiting(sitingView(street.map, street.kinds), [recommendation({ type: 'off_doorstep' })], f).penalty;
    }

    it('fails on either doorstep tile', () => {
      expect(penaltyAt(footprint([2, 3]))).toBe(1);
      expect(penaltyAt(footprint([3, 3]))).toBe(1);
    });
    it('passes one row further south, and beside the building', () => {
      expect(penaltyAt(footprint([2, 4]))).toBe(0);
      expect(penaltyAt(footprint([1, 3]))).toBe(0);
      expect(penaltyAt(footprint([4, 3]))).toBe(0);
      expect(penaltyAt(footprint([2, 0]))).toBe(0);
    });
    it('fails when only one tile of a wider piece is on the doorstep', () => {
      expect(penaltyAt({ x: 1, y: 3, w: 2, h: 1 })).toBe(1);
      expect(penaltyAt({ x: 3, y: 3, w: 2, h: 1 })).toBe(1);
      expect(penaltyAt({ x: 0, y: 3, w: 2, h: 1 })).toBe(0);
    });
    it('passes for the building at its own footprint', () => {
      expect(penaltyAt({ x: 2, y: 1, w: 2, h: 2 })).toBe(0);
    });
    it('does not count a building site', () => {
      expect(penaltyAt({ x: 5, y: 3, w: 2, h: 1 })).toBe(0);
    });
  });

  it('doorstep_free: a building is not put where something built already stands on its doorstep', () => {
    // A statue at 2,3 and a rock at 4,3. A natural thing in the way is the business of front_clear, not of this rule.
    const square = sketchWorld({ rows: ['.......', '.......', '.......', '..N.o..', '.......'] });
    const penalty = (x: number, y: number): number =>
      assessSiting(sitingView(square.map, square.kinds), [recommendation({ type: 'doorstep_free' })], { x, y, w: 2, h: 2 }).penalty;
    expect(penalty(1, 1)).toBe(1);
    expect(penalty(2, 1)).toBe(1);
    expect(penalty(3, 1)).toBe(0);
    expect(penalty(1, 0)).toBe(0);
  });

  it('adds only unmet recommendation weights and reports broken constraints separately', () => {
    const constraint: SitingRequirement = { rule: { type: 'front_clear' }, strength: 'constraint', weight: 10, say: '' };
    const water = recommendation({ type: 'near_water', within: 1 }, 3);
    const ground = recommendation({ type: 'near_ground', grounds: ['tilled_soil'], within: 1 }, 6);
    const rock = recommendation({ type: 'near_feature', kinds: ['rock'], within: 1 }, 5);
    expect(assessSiting(view, [constraint, water, ground, rock], footprint([1, 2]))).toEqual({
      broken: [constraint], unmet: [water, ground], penalty: 9,
    });
  });
});
