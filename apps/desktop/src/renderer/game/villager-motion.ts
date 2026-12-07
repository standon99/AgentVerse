import type { Facing, MovementPlan, TilePoint } from '@agentverse/protocol';

/** Where a villager is at one moment, in tile units (fractional while walking). */
export interface MotionSample {
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
}

/** Simulated time to walk one tile; used only to ease a villager back onto its tile after a stop. */
const SETTLE_MS_PER_TILE = 450;
/** A drawn position this close (in tiles) to where it should be counts as already there. */
const NEAR = 0.05;
/**
 * When a new plan finds the villager drawn away from where the plan puts it, the difference is
 * absorbed over time at this pace (well under walking speed, so the walk's own pace stays steady
 * to the eye). Beyond MAX_OFFSET tiles it is not worth hiding and the villager is simply placed.
 */
const CATCH_UP_MS_PER_TILE = 900;
const CATCH_UP_MIN_MS = 250;
const CATCH_UP_MAX_MS = 1200;
const MAX_OFFSET = 2;
/** Steps ahead that decide which way a villager faces, so a zigzag path reads as one direction. */
const FACING_WINDOW = 4;

/**
 * Follows a villager's movement plans from the core and says where it is at any simulation time,
 * by interpolating between the timed steps. Nothing is sent per frame: one plan covers a whole
 * walk, and the answer depends only on the time asked, so a view that was stopped (hidden) and
 * resumes is simply where the plan says it is.
 *
 * The simulation itself snaps (a plan replaced mid-walk, a walk cut short). The view keeps the
 * plan's own timeline and hides such a snap with a visual offset: the villager is drawn where it
 * already was, and the offset shrinks to nothing at a gentle pace, so there is never a jump.
 */
export class VillagerMotion {
  private plan: MovementPlan | null = null;
  /** The way to face for each step of the plan, or undefined to keep facing as before. */
  private facings: readonly (Facing | undefined)[] = [];
  private tile: TilePoint;
  private facing: Facing;
  /**
   * The way told to face (an action starting) that takes hold when the walk has been drawn to its
   * end. The core says "arrived and turned" a little before the view has drawn the last step, and
   * those last samples must not turn the villager back the way it was walking.
   */
  private endFacing: Facing | undefined;
  private offsetX = 0;
  private offsetY = 0;
  private offsetFrom = 0;
  private offsetMs = 0;
  private offsetFacing: Facing = 's';
  private readonly scratch: MotionSample = { x: 0, y: 0, facing: 's', moving: false };

  constructor(x: number, y: number, facing: Facing, plan: MovementPlan | null = null) {
    this.tile = { x, y };
    this.facing = facing;
    this.plan = plan;
    this.facings = plan ? planFacings(plan) : [];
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
    const hereX = here.x;
    const hereY = here.y;
    this.plan = plan;
    this.facings = planFacings(plan);
    this.endFacing = undefined;
    const last = plan.steps.at(-1);
    if (last) this.tile = { x: last.x, y: last.y };
    const target = this.planAt(nowMs, this.scratch);
    this.absorb(hereX - target.x, hereY - target.y, nowMs, true);
  }

  /** The core says the villager stopped on `at` at `atMs`. */
  stop(at: TilePoint, atMs: number, nowMs: number): void {
    const plan = this.plan;
    const last = plan?.steps.at(-1);
    this.tile = { x: at.x, y: at.y };
    if (plan && last && last.x === at.x && last.y === at.y) {
      // The walk ended where it was planned to; let the interpolation finish it.
      return;
    }
    const here = this.sample(nowMs);
    const hereX = here.x;
    const hereY = here.y;
    this.plan = null;
    this.facings = [];
    this.endFacing = undefined;
    this.absorb(hereX - at.x, hereY - at.y, nowMs, false);
  }

  /** Turns to face a direction (an action starting, a conversation), for good once any walk drawn now is over. */
  face(facing: Facing): void {
    this.facing = facing;
    this.endFacing = facing;
  }

  /** Puts the villager on a tile at once (a fresh world view). */
  place(x: number, y: number, facing: Facing, plan: MovementPlan | null): void {
    this.tile = { x, y };
    this.facing = facing;
    this.endFacing = undefined;
    this.plan = plan;
    this.facings = plan ? planFacings(plan) : [];
    this.offsetMs = 0;
  }

  /**
   * Where the villager is at `nowMs`. Returns a shared object that the next call overwrites, so
   * the render loop allocates nothing per villager per frame.
   */
  sample(nowMs: number): MotionSample {
    const out = this.planAt(nowMs, this.scratch);
    if (this.offsetMs > 0) {
      const t = (nowMs - this.offsetFrom) / this.offsetMs;
      if (t < 1) {
        // Time can step back a little when the clock estimate is corrected; that is just "not yet".
        const left = 1 - Math.max(0, t);
        out.x += this.offsetX * left;
        out.y += this.offsetY * left;
        if (!out.moving) out.facing = this.offsetFacing;
        out.moving = true;
        this.facing = out.facing;
      } else {
        this.offsetMs = 0;
      }
    }
    return out;
  }

  /** Interpolates the cart from the previous tile to the start of this step. */
  trail(nowMs: number, at: TilePoint): TilePoint {
    const plan = this.plan;
    if (plan === null) return at;
    const index = plan.steps.findIndex((step) => step.atMs > nowMs);
    if (index < 0) return at;
    const before = plan.steps[index - 1];
    const from = before ?? plan.from;
    const previous = plan.steps[index - 2] ?? (index === 1 ? plan.from : at);
    if (previous.x === from.x && previous.y === from.y) return at;
    const stop = plan.steps[index]!;
    const startMs = before?.atMs ?? plan.startMs;
    const progress = Math.max(0, Math.min(1, (nowMs - startMs) / (stop.atMs - startMs)));
    return { x: previous.x + (from.x - previous.x) * progress, y: previous.y + (from.y - previous.y) * progress };
  }

  /** Whether a drawn-position correction is still being absorbed (the view should keep animating). */
  get settling(): boolean {
    return this.offsetMs > 0;
  }

  /** Starts hiding a gap between where it was drawn and where it should be (`dx`, `dy`: drawn minus target). */
  private absorb(dx: number, dy: number, nowMs: number, capped: boolean): void {
    const size = Math.hypot(dx, dy);
    if (size <= NEAR || (capped && size > MAX_OFFSET)) {
      this.offsetMs = 0;
      return;
    }
    this.offsetX = dx;
    this.offsetY = dy;
    this.offsetFrom = nowMs;
    this.offsetMs = capped ? Math.min(CATCH_UP_MAX_MS, Math.max(CATCH_UP_MIN_MS, size * CATCH_UP_MS_PER_TILE)) : size * SETTLE_MS_PER_TILE;
    // It is walking back towards the target, so it faces the way opposite the gap.
    this.offsetFacing = dominantFacing(-dx, -dy) ?? this.facing;
  }

  /** The plan's own position at a time, ignoring any offset. */
  private planAt(nowMs: number, out: MotionSample): MotionSample {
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
    for (let i = 0; i < plan.steps.length; i++) {
      const step = plan.steps[i] as MovementPlan['steps'][number];
      if (nowMs < step.atMs) {
        const span = step.atMs - fromMs;
        const t = span <= 0 ? 1 : Math.max(0, Math.min(1, (nowMs - fromMs) / span));
        out.x = fromX + (step.x - fromX) * t;
        out.y = fromY + (step.y - fromY) * t;
        out.moving = nowMs >= fromMs;
        const facing = this.facings[i];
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
    // The walk is over: the villager stands facing as it was last told.
    if (this.endFacing) this.facing = this.endFacing;
    out.facing = this.facing;
    return out;
  }
}

/** The way to face for each step: the main direction of the next few steps, not of this one alone. */
function planFacings(plan: MovementPlan): (Facing | undefined)[] {
  const steps = plan.steps;
  const result: (Facing | undefined)[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i] as MovementPlan['steps'][number];
    const before = i === 0 ? plan.from : (steps[i - 1] as MovementPlan['steps'][number]);
    if (dominantFacing(step.x - before.x, step.y - before.y) === undefined) {
      result.push(undefined);
      continue;
    }
    const last = Math.min(steps.length - 1, i + FACING_WINDOW - 1);
    const ahead = steps[last] as MovementPlan['steps'][number];
    let dx = ahead.x - before.x;
    let dy = ahead.y - before.y;
    if (last - i + 1 < FACING_WINDOW && steps.length > FACING_WINDOW) {
      // Near the end there are fewer steps to look at; a staircase must not turn to face along
      // its last step, so look back as well, but only if that shows a staircase.
      const first = steps.length - FACING_WINDOW;
      const start = first === 0 ? plan.from : (steps[first - 1] as MovementPlan['steps'][number]);
      const end = steps[steps.length - 1] as MovementPlan['steps'][number];
      if (isStaircase(end.x - start.x, end.y - start.y)) {
        dx = end.x - start.x;
        dy = end.y - start.y;
      }
    }
    result.push(dominantFacing(dx, dy) ?? dominantFacing(step.x - before.x, step.y - before.y));
  }
  return result;
}

/** A movement that goes about as far across as down: a zigzag of single steps. */
function isStaircase(dx: number, dy: number): boolean {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  return Math.min(ax, ay) >= 1 && Math.abs(ax - ay) <= 1;
}

/**
 * One of the four directions the art has, for a movement: the longer axis wins and a tie goes to
 * horizontal. Undefined for no movement.
 */
export function dominantFacing(dx: number, dy: number): Facing | undefined {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < 1e-6 && ay < 1e-6) return undefined;
  if (ay > ax) return dy < 0 ? 'n' : 's';
  return dx < 0 ? 'w' : 'e';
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
