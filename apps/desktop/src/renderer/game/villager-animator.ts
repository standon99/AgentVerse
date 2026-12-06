import type { Facing } from '@agent-village/protocol';
import type { ActionAnimation, GameAnimation, SheetDirection } from '../art/manifest.js';

/** What the villager's conversation makes it do, which outranks village life when standing still. */
export type AgentPose =
  /** Village life: whatever the simulation has it doing. */
  | 'none'
  /** Dormant conversation: dozing where it stands. */
  | 'asleep'
  /** Agent working: thinking, using a tool, or writing its reply. */
  | 'thinking'
  | 'tool-work'
  | 'talking'
  | 'working'
  /** Needs the user: has walked to the cursor; hops once on arrival. */
  | 'attention';

export interface AnimatorInput {
  readonly nowMs: number;
  readonly moving: boolean;
  readonly facing: Facing;
  /** The simulation action being performed, with its animation tag ("chop", "fish"). */
  readonly action: { readonly actionId: string; readonly animation: string; readonly startMs: number } | null;
  readonly agent: AgentPose;
  /** When the "look at me" hop started; it plays once. */
  readonly hopStartMs: number | null;
  /** Per-villager number that picks a sitting or emote pose, so not everyone sits alike. */
  readonly seed: number;
}

export interface PoseChoice {
  animation: string;
  /** The tool part drawn with the animation, if any. */
  tool: string | null;
  direction: SheetDirection;
  /** Index into the animation's frames. */
  frame: number;
}

interface Clip {
  readonly animation: string;
  readonly tool: string | null;
  /** Rest after each play of a non-looping clip, holding the last frame. */
  readonly restMs?: number;
}

/** Idle starts at one of this many offsets, this far apart, chosen by the villager's seed. */
const IDLE_PHASES = 24;
const IDLE_PHASE_MS = 170;

const IDLE: Clip = { animation: 'idle', tool: null };
const WALK: Clip = { animation: 'walk', tool: null };
const SIT: Clip = { animation: 'sit', tool: null };
const EMOTE: Clip = { animation: 'emote', tool: null };
const AXE: Clip = { animation: 'tool_axe', tool: 'tool.axe' };
const HAMMER: Clip = { animation: 'tool_hammer', tool: 'tool.hammer' };
const HOP_ONCE: Clip = { animation: 'hop', tool: null };

/**
 * The simulation's animation tags mapped to the manifest's animations. Actions whose tag is shared
 * by different jobs are refined by action id below (digging a stump is axe work; planting waters).
 */
const BY_TAG: Readonly<Record<string, Clip>> = {
  idle: IDLE,
  look_around: IDLE,
  sit: SIT,
  sleep: SIT,
  eat: SIT,
  campfire: SIT,
  talk: EMOTE,
  chop: AXE,
  mine: { animation: 'tool_axe', tool: 'tool.pickaxe' },
  dig: { animation: 'watering', tool: 'tool.watering_can', restMs: 300 },
  // Reaching into a bush: the thrusting body of the watering animation, without the can.
  gather: { animation: 'watering', tool: null, restMs: 300 },
  fish: { animation: 'tool_rod', tool: 'tool.fishing_rod', restMs: 2500 },
  build: HAMMER,
  cheer: { animation: 'hop', tool: null, restMs: 350 },
};

const BY_ACTION: Readonly<Record<string, Clip>> = {
  clear_stump: AXE,
  plant_sapling: { animation: 'watering', tool: 'tool.watering_can', restMs: 300 },
};

/** The manifest's game actions (sow, harvest, build...): which animation and tool each uses. */
export type ActionClips = Readonly<Record<string, ActionAnimation>>;

/** Rest after each play of a non-looping action clip, which the manifest does not say. */
const REST_AFTER_MS: Readonly<Record<string, number>> = { sow: 300, harvest: 300, water: 300, fish: 2500 };

/** The clip the manifest gives a simulation animation tag, if it names that action. */
function manifestClip(tag: string, actions: ActionClips | undefined): Clip | undefined {
  const action = actions?.[tag];
  if (!action) return undefined;
  const restMs = REST_AFTER_MS[tag];
  return restMs === undefined ? { animation: action.animation, tool: action.tool } : { animation: action.animation, tool: action.tool, restMs };
}

const AGENT: Readonly<Record<Exclude<AgentPose, 'none' | 'attention'>, Clip>> = {
  asleep: SIT,
  thinking: SIT,
  'tool-work': HAMMER,
  talking: EMOTE,
  working: IDLE,
};

/** Every tool a clip may use, so their sheets can be prepared ahead. */
export const CLIP_TOOLS: readonly (readonly [animation: string, tool: string | null])[] = [
  ...new Map(
    [...Object.values(BY_TAG), ...Object.values(BY_ACTION), ...Object.values(AGENT)]
      .filter((c) => c.tool !== null || c.animation === 'watering')
      .map((c) => [`${c.animation}|${c.tool ?? ''}`, [c.animation, c.tool] as const]),
  ).values(),
];

export function directionOf(facing: Facing): SheetDirection {
  switch (facing) {
    case 'n':
      return 'n';
    case 's':
      return 's';
    case 'e':
    case 'ne':
    case 'se':
      return 'e';
    case 'w':
    case 'nw':
    case 'sw':
      return 'w';
  }
}

/**
 * Picks the animation, tool and frame for a villager at one moment. Pure: the same input always
 * gives the same picture, so the renderer can be stopped and resumed and nothing drifts.
 *
 * Actions are drawn as the manifest's `characters.actions` say when it names them (sow, harvest,
 * build, chop, mine, fish), so a changed art set changes the villagers without a code change; the
 * built-in table below is the fallback.
 *
 * Walking always shows walking. Standing still, the conversation's state comes first (agent work
 * takes priority over village life), then the simulation's current action, then idling.
 */
export function choosePose(input: AnimatorInput, animations: Readonly<Record<string, GameAnimation>>, out: PoseChoice, actions?: ActionClips): PoseChoice {
  out.direction = directionOf(input.facing);
  let clip: Clip;
  let startMs = 0;
  if (input.moving) {
    clip = WALK;
  } else if (input.agent === 'attention') {
    const hop = animations[HOP_ONCE.animation];
    const hopEnd = input.hopStartMs === null || !hop ? Number.NEGATIVE_INFINITY : input.hopStartMs + hop.frames.length * hop.frameMs;
    if (input.hopStartMs !== null && input.nowMs < hopEnd) {
      clip = HOP_ONCE;
      startMs = input.hopStartMs;
    } else {
      clip = IDLE;
    }
  } else if (input.agent !== 'none') {
    clip = AGENT[input.agent];
  } else if (input.action) {
    clip = BY_ACTION[input.action.actionId] ?? manifestClip(input.action.animation, actions) ?? BY_TAG[input.action.animation] ?? IDLE;
    startMs = input.action.startMs;
  } else {
    clip = IDLE;
  }
  if (clip === IDLE && startMs === 0) {
    // Each villager breathes on its own beat rather than all in step.
    startMs = -(Math.abs(input.seed) % IDLE_PHASES) * IDLE_PHASE_MS;
  }
  const anim = animations[clip.animation] ?? animations[IDLE.animation];
  out.animation = animations[clip.animation] ? clip.animation : IDLE.animation;
  out.tool = animations[clip.animation] ? clip.tool : null;
  out.frame = anim ? frameAt(anim, clip, Math.max(0, input.nowMs - startMs), input.seed) : 0;
  return out;
}

function frameAt(anim: GameAnimation, clip: Clip, elapsedMs: number, seed: number): number {
  const count = anim.frames.length;
  if (count === 0) return 0;
  if (anim.poses) {
    // Alternative poses, not a sequence: hold one, chosen per villager.
    return Math.abs(seed) % count;
  }
  const playMs = count * anim.frameMs;
  if (anim.loop && clip.restMs === undefined) {
    return Math.floor(elapsedMs / anim.frameMs) % count;
  }
  if (clip === HOP_ONCE) {
    return Math.min(count - 1, Math.floor(elapsedMs / anim.frameMs));
  }
  const cycle = playMs + (clip.restMs ?? 0);
  return Math.min(count - 1, Math.floor((elapsedMs % cycle) / anim.frameMs));
}

/** The longest a villager keeps its old pose, finishing the frame it is on, before the new one shows. */
export const POSE_HOLD_MAX_MS = 120;

/**
 * Makes a villager change animation on a frame boundary instead of mid-frame. Fed each frame's
 * chosen pose, it keeps showing the old pose until that pose's current frame has run its time
 * (at most POSE_HOLD_MAX_MS), then lets the new one through. Starting to walk is never held, so
 * the legs move as the villager does. One per villager; changes its fields in place and
 * allocates nothing per frame.
 */
export class PoseSwitcher {
  private animation = '';
  private tool: string | null = null;
  private direction: SheetDirection = 's';
  private frame = -1;
  /** When the frame now shown first appeared. */
  private frameSinceMs = 0;
  private frameMs = 0;

  /** Adjusts `pose` in place to what should actually be drawn at `nowMs`. */
  apply(pose: PoseChoice, animations: Readonly<Record<string, GameAnimation>>, nowMs: number): void {
    const changed = pose.animation !== this.animation || pose.tool !== this.tool;
    if (changed && this.frame >= 0 && pose.animation !== 'walk' && nowMs - this.frameSinceMs < Math.min(this.frameMs, POSE_HOLD_MAX_MS) && nowMs >= this.frameSinceMs) {
      // Still inside the old frame: keep drawing it.
      pose.animation = this.animation;
      pose.tool = this.tool;
      pose.direction = this.direction;
      pose.frame = this.frame;
      return;
    }
    if (changed || pose.frame !== this.frame || pose.direction !== this.direction) {
      this.animation = pose.animation;
      this.tool = pose.tool;
      this.direction = pose.direction;
      this.frame = pose.frame;
      this.frameSinceMs = nowMs;
      this.frameMs = animations[pose.animation]?.frameMs ?? 0;
    }
  }
}
