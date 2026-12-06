import type { Facing, MovementPlan, TilePoint } from '@agent-village/protocol';

/** Where a villager is at one moment, in tile units (fractional while walking). */
export interface MotionSample {
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
}

/** Simulated time to walk one tile; used only to ease a villager back onto its tile after a stop. */
const SETTLE_MS_PER_TILE = 450;
/** Closer than this (in tiles) counts as already there. */
const NEAR = 0.05;

/**
 * Follows a villager's movement plans from the core and says where it is at any simulation time,
 * by interpolating between the timed steps. Nothing is sent per frame: one plan covers a whole walk.
 *
 * Two corrections keep motion continuous where the simulation itself snaps: a new plan starts
 * from where the villager is drawn rather than from the tile it last reached, and a walk cut
 * short eases the villager back onto its tile instead of teleporting it there.
 */
export class VillagerMotion {
  private plan: MovementPlan | null = null;
  private tile: TilePoint;
  private facing: Facing;
  private readonly scratch: MotionSample = { x: 0, y: 0, facing: 's', moving: false };

  constructor(x: number, y: number, facing: Facing, plan: MovementPlan | null = null) {
    this.tile = { x, y };
    this.facing = facing;
    this.plan = plan;
  }

  /** The tile it last stood on (or will stand on when the walk ends). */
  get restingTile(): TilePoint {
    const last = this.plan?.steps.at(-1);
    return last ? { x: last.x, y: last.y } : this.tile;
  }

  /** Whether a walk is still under way at `nowMs`. */
  isWalking(nowMs: number): boolean {
    const end = this.plan?.steps.at(-1)?.atMs;
    return end !== undefined && nowMs < end;
  }

  setPlan(plan: MovementPlan, nowMs: number): void {
    const here = this.sample(nowMs);
    const from = Math.hypot(here.x - plan.from.x, here.y - plan.from.y) > NEAR ? { x: here.x, y: here.y } : plan.from;
    this.plan = { startMs: Math.max(plan.startMs, Math.min(nowMs, plan.steps[0]?.atMs ?? nowMs)), from, steps: plan.steps };
    const last = plan.steps.at(-1);
    if (last) this.tile = { x: last.x, y: last.y };
  }

  /** The core says the villager stopped on `at` at `atMs`. */
  stop(at: TilePoint, atMs: number, nowMs: number): void {
    const plan = this.plan;
    const last = plan?.steps.at(-1);
    this.tile = { x: at.x, y: at.y };
    if (plan && last && last.x === at.x && last.y === at.y && Math.abs(last.atMs - atMs) < 1) {
      // The walk ended as planned; let the interpolation finish it.
      return;
    }
    const here = this.sample(nowMs);
    const distance = Math.hypot(here.x - at.x, here.y - at.y);
    if (distance <= NEAR) {
      this.plan = null;
      return;
    }
    this.plan = { startMs: nowMs, from: { x: here.x, y: here.y }, steps: [{ x: at.x, y: at.y, atMs: nowMs + distance * SETTLE_MS_PER_TILE }] };
  }

  /** Turns to face a direction (an action starting, a conversation). */
  face(facing: Facing): void {
    this.facing = facing;
  }

  /** Puts the villager on a tile at once (a fresh world view). */
  place(x: number, y: number, facing: Facing, plan: MovementPlan | null): void {
    this.tile = { x, y };
    this.facing = facing;
    this.plan = plan;
  }

  /**
   * Where the villager is at `nowMs`. Returns a shared object that the next call overwrites, so
   * the render loop allocates nothing per villager per frame.
   */
  sample(nowMs: number): MotionSample {
    const out = this.scratch;
    const plan = this.plan;
    out.moving = false;
    out.facing = this.facing;
    if (!plan || plan.steps.length === 0) {
      out.x = this.tile.x;
      out.y = this.tile.y;
      return out;
    }
    let fromX = plan.from.x;
    let fromY = plan.from.y;
    let fromMs = plan.startMs;
    for (const step of plan.steps) {
      if (nowMs < step.atMs) {
        const span = step.atMs - fromMs;
        const t = span <= 0 ? 1 : Math.max(0, Math.min(1, (nowMs - fromMs) / span));
        out.x = fromX + (step.x - fromX) * t;
        out.y = fromY + (step.y - fromY) * t;
        out.moving = nowMs >= fromMs;
        const facing = facingTowards(step.x - fromX, step.y - fromY);
        if (facing) {
          this.facing = facing;
          out.facing = facing;
        }
        return out;
      }
      fromX = step.x;
      fromY = step.y;
      fromMs = step.atMs;
    }
    out.x = fromX;
    out.y = fromY;
    return out;
  }
}

/** The compass direction of a movement, or undefined for none. */
export function facingTowards(dx: number, dy: number): Facing | undefined {
  const sx = Math.abs(dx) < 1e-6 ? 0 : Math.sign(dx);
  const sy = Math.abs(dy) < 1e-6 ? 0 : Math.sign(dy);
  if (sx === 0 && sy === 0) return undefined;
  return FACINGS[(sy + 1) * 3 + (sx + 1)];
}

/** Indexed by (sign(dy) + 1) * 3 + (sign(dx) + 1); the centre is no movement. */
const FACINGS: readonly (Facing | undefined)[] = ['nw', 'n', 'ne', 'w', undefined, 'e', 'sw', 's', 'se'];
