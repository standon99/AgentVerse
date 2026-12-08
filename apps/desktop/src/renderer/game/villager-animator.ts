import type { Facing } from '@agentverse/protocol';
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
  /** The simulation action being performed, with its animation tag ("chop", "fish"); only between its started and ended events. */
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
  /** A prop drawn over the finished picture (the book), if any. */
  prop?: string | null;
  direction: SheetDirection;
  /** Index into the animation's frames. */
  frame: number;
}

interface Clip {
  readonly animation: string;
  readonly tool: string | null;
  /** Rest after each play of a non-looping clip, holding the last frame. */
  readonly restMs?: number;
  /** Which of a `poses` animation's alternative poses to hold, instead of one picked per villager. */
  readonly pose?: number;
  /** A prop drawn over the villager after every layer (the book). */
  readonly prop?: string;
}

/** Idle starts at one of this many offsets, this far apart, chosen by the villager's seed. */
const IDLE_PHASES = 24;
const IDLE_PHASE_MS = 170;

const IDLE: Clip = { animation: 'idle', tool: null };
const WALK: Clip = { animation: 'walk', tool: null };
const SIT: Clip = { animation: 'sit', tool: null };
const EMOTE: Clip = { animation: 'emote', tool: null };
const HAMMER: Clip = { animation: 'tool_hammer', tool: 'tool.hammer' };
const HOP_ONCE: Clip = { animation: 'hop', tool: null };

/**
 * The simulation's action ids that the manifest names differently. Most actions are named by
 * their own id (`fish`, `read`, `draw_water`); these are the older ones the manifest names by
 * what they do. Several map to one name: felling a tree and clearing a stump are both `chop`.
 * Picking berries is the empty-handed reach that `sow` describes.
 */
const MANIFEST_NAME: Readonly<Record<string, string>> = {
  chop_tree: 'chop',
  clear_stump: 'chop',
  gather_stone: 'mine',
  construct: 'build',
  build_dam: 'build',
  remove_dam: 'build',
  plant_sapling: 'water',
  forage: 'sow',
};

/** The manifest's game actions: which animation and tool each uses, by the manifest's name for the action. */
export type ActionClips = Readonly<Record<string, ActionAnimation>>;

/** What the village knows without a manifest: the actions that always had a picture. */
const BUILT_IN_ACTIONS: ActionClips = {
  chop: { animation: 'tool_axe', tool: 'tool.axe' },
  mine: { animation: 'tool_axe', tool: 'tool.pickaxe' },
  water: { animation: 'watering', tool: 'tool.watering_can' },
  fish: { animation: 'tool_rod', tool: 'tool.fishing_rod' },
  build: { animation: 'tool_hammer', tool: 'tool.hammer' },
  rest: { animation: 'sit', tool: null },
  sit_bench: { animation: 'sit', tool: null, pose: 2 },
  celebrate: { animation: 'hop', tool: null },
};

/** Rest after each play of a non-looping action clip, which the manifest does not say. */
const REST_AFTER_MS: Readonly<Record<string, number>> = { sow: 300, harvest: 300, water: 300, fish: 2500 };

/**
 * Poses with no tool and no prop that village life uses, by the simulation's animation tag, for
 * actions the manifest does not name (sleeping, eating, warming at a fire, chatting). They show a
 * body pose only; a tag never borrows the tool of an action that happens to share it.
 */
const BODY_BY_TAG: Readonly<Record<string, Clip>> = {
  sit: SIT,
  sleep: SIT,
  eat: SIT,
  campfire: { ...SIT, pose: 1 },
  talk: EMOTE,
};

/**
 * The clip for an action. The manifest's `characters.actions` decides, by the action's own name
 * (`draw_water` is the empty-handed reach even though the simulation's tag for it, `water`, is also
 * the manifest's name for watering a crop with a can). An action the manifest does not name gets a
 * plain body pose if village life has one for its tag, else idle: never another action's tool.
 */
function actionClip(action: { readonly actionId: string; readonly animation: string }, actions: ActionClips | undefined): Clip {
  const key = MANIFEST_NAME[action.actionId] ?? action.actionId;
  const named = (actions ?? BUILT_IN_ACTIONS)[key];
  if (named) {
    const restMs = REST_AFTER_MS[key];
    return {
      animation: named.animation,
      tool: named.tool,
      ...(restMs === undefined ? {} : { restMs }),
      ...(named.pose === undefined ? {} : { pose: named.pose }),
      ...(named.prop === undefined ? {} : { prop: named.prop }),
    };
  }
  return BODY_BY_TAG[action.animation] ?? IDLE;
}

const AGENT: Readonly<Record<Exclude<AgentPose, 'none' | 'attention'>, Clip>> = {
  asleep: SIT,
  thinking: SIT,
  'tool-work': HAMMER,
  talking: EMOTE,
  working: IDLE,
};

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
 * Actions are drawn as the manifest's `characters.actions` say (sow, harvest, build, chop, mine,
 * fish, read, sit on a bench...), so a changed art set changes the villagers without a code change;
 * the small built-in table is only for a manifest that has no such section.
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
    clip = actionClip(input.action, actions);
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
  out.prop = animations[clip.animation] ? (clip.prop ?? null) : null;
  out.frame = anim ? frameAt(anim, clip, Math.max(0, input.nowMs - startMs), input.seed) : 0;
  return out;
}

function frameAt(anim: GameAnimation, clip: Clip, elapsedMs: number, seed: number): number {
  const count = anim.frames.length;
  if (count === 0) return 0;
  if (anim.poses) {
    // Alternative poses, not a sequence: hold the action's own, or one chosen per villager.
    return clip.pose !== undefined && clip.pose < count ? clip.pose : Math.abs(seed) % count;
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
  private prop: string | null = null;
  private direction: SheetDirection = 's';
  private frame = -1;
  /** When the frame now shown first appeared. */
  private frameSinceMs = 0;
  private frameMs = 0;

  /** Adjusts `pose` in place to what should actually be drawn at `nowMs`. */
  apply(pose: PoseChoice, animations: Readonly<Record<string, GameAnimation>>, nowMs: number, immediate = false): void {
    const changed = pose.animation !== this.animation || pose.tool !== this.tool || (pose.prop ?? null) !== this.prop;
    if (!immediate && changed && this.frame >= 0 && pose.animation !== 'walk' && nowMs - this.frameSinceMs < Math.min(this.frameMs, POSE_HOLD_MAX_MS) && nowMs >= this.frameSinceMs) {
      // Still inside the old frame: keep drawing it.
      pose.animation = this.animation;
      pose.tool = this.tool;
      pose.prop = this.prop;
      pose.direction = this.direction;
      pose.frame = this.frame;
      return;
    }
    if (changed || pose.frame !== this.frame || pose.direction !== this.direction) {
      this.animation = pose.animation;
      this.tool = pose.tool;
      this.prop = pose.prop ?? null;
      this.direction = pose.direction;
      this.frame = pose.frame;
      this.frameSinceMs = nowMs;
      this.frameMs = animations[pose.animation]?.frameMs ?? 0;
    }
  }
}
