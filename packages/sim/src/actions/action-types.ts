import type { IntentSource, RejectionCode } from '../events.js';

export type TargetKind = 'none' | 'tile' | 'feature' | 'landmark' | 'villager';

/** Parameters of a condition or effect. Flat and serialisable, so the catalogue is plain data. */
export type RuleParams = Readonly<Record<string, string | number | boolean>>;

export interface ConditionSpec {
  /** Id of a registered condition rule. Ignored when `anyOf` is given. */
  readonly check: string;
  readonly params?: RuleParams;
  /** Passes when any of these passes. */
  readonly anyOf?: readonly ConditionSpec[];
}

export interface EffectSpec {
  /** Id of a registered effect rule. */
  readonly op: string;
  readonly params?: RuleParams;
}

/** Where the villager stands while performing. */
export type StandMode =
  /** Right where it is; no walking. */
  | 'here'
  /** On the target tile (falls back to a neighbour when the tile cannot be entered). */
  | 'on'
  /** On a tile touching the target, diagonals included. */
  | 'adjacent'
  /** On a tile sharing an edge with the target (never a diagonal), so the villager can face it squarely. */
  | 'orthogonal'
  /** On a tile directly south of the target's footprint (a market stall's counter). */
  | 'south';

/** Which way the villager faces while performing. */
export type FacingMode =
  /** Towards the target (its nearest tile, for a building). The default whenever there is a target. */
  | 'target'
  /** The opposite way, with its back to the target (reading against a tree). */
  | 'away';

export interface ActionTargetSpec {
  /** Target forms the action accepts. */
  readonly accepts: readonly TargetKind[];
  /** The target must be, or resolve to, a feature carrying this tag. */
  readonly featureTag?: string;
  /** With no target, when nothing nearby has `featureTag`, look for this tag instead (shelter: a hut, else a tree). */
  readonly fallbackTag?: string;
  /** The target tile must pass this registered tile rule. */
  readonly tileRule?: string;
  /** With no target: pick the nearest suitable one, a random nearby tile, or act on the spot. */
  readonly whenNone?: 'nearest' | 'random_nearby' | 'self';
  /** How far (in tiles) "nearest" and "random_nearby" look. */
  readonly searchRadius?: number;
  readonly stand: StandMode;
  /**
   * A registered place rule the standing tile must satisfy (`RuleRegistries.places`): "open
   * ground" for resting, "bank" for fishing. With `stand: 'here'` the villager walks to the
   * nearest fitting tile first if the one it is on does not fit.
   */
  readonly standRule?: string;
  /** Default `target`: facing what it works on. Ignored for on-the-spot actions with no target. */
  readonly facing?: FacingMode;
  /** The target is an animal (idle or grazing), found by `none` (nearest), a tile or a landmark. */
  readonly animal?: boolean;
}

/**
 * One thing a villager can do, as data. Conditions and effects name rules in registries, so new
 * actions can be composed without new code, and the whole catalogue can be shown to an LLM.
 */
export interface ActionDefinition {
  readonly id: string;
  /** A few words, e.g. "Chop a tree". */
  readonly title: string;
  /** One sentence written for an LLM: what it does and when it is a good idea. */
  readonly description: string;
  readonly target: ActionTargetSpec;
  /** Time spent performing once in place, in simulated ms. */
  readonly durationMs: number;
  readonly preconditions: readonly ConditionSpec[];
  /** Items consumed when the action completes. */
  readonly costs: Readonly<Record<string, number>>;
  readonly effects: readonly EffectSpec[];
  /** What it gives, for people and LLMs ("wood 1-3"). Informational; effects decide. */
  readonly yields: string;
  /** Renderer animation tag. */
  readonly animation: string;
  /** Past-tense phrase for event summaries; `{target}` is replaced by the target's description. */
  readonly doneText: string;
  /** Whether the action changes the target tile, which makes protection rules apply. */
  readonly modifiesTarget: boolean;
  /** Worth recording in the digest's recent events. */
  readonly notable: boolean;
  /** Not offered to the director or autonomy; used internally (the listening half of a chat). */
  readonly internal?: boolean;
  /**
   * Left out of the orchestrator's catalogue because the world already does it unasked (building
   * placed sites, sheltering from storms). Still valid for the user and scripted life.
   */
  readonly notForDirector?: boolean;
  /**
   * When the villager lacks what the target site needs and a storehouse holds it, it first walks
   * to the nearest such storehouse and takes it (building: supply from the stockpile).
   */
  readonly fetchesFromStore?: boolean;
  /** Free-form tags; `leisure` marks actions villagers take for the pleasure of it. */
  readonly tags?: readonly string[];
  /** When set, the action lasts a seeded draw between `durationMs` and this (read for 30 to 60 s). */
  readonly durationMaxMs?: number;
  /**
   * Only one villager at a time: `target` reserves the target feature (one on a bench), `stand`
   * the tile it is performed from (one per side of a well), or a seat along a bench.
   */
  readonly exclusive?: 'target' | 'stand' | 'seat';
  /** For two-villager actions: the internal action the target villager performs meanwhile. */
  readonly partnerAction?: string;
  /** The action the same villager attempts next near the completed task. */
  readonly followedBy?: string;
}

export type IntentTarget =
  | { readonly type: 'none' }
  | { readonly type: 'tile'; readonly x: number; readonly y: number }
  | { readonly type: 'feature'; readonly featureId: string }
  | { readonly type: 'landmark'; readonly landmarkId: string }
  | { readonly type: 'villager'; readonly villagerId: string };

/** A request for a villager to do something. The single way anything changes the world through villagers. */
export interface Intent {
  readonly villagerId: string;
  readonly actionId: string;
  readonly target?: IntentTarget;
  readonly source: IntentSource;
}

export type IntentResult =
  | {
      readonly accepted: true;
      readonly intentId: string;
      readonly villagerId: string;
      readonly actionId: string;
      /** "Mia will chop the tree at 12,5 (about 9 s walk)". */
      readonly summary: string;
    }
  | { readonly accepted: false; readonly code: RejectionCode; readonly reason: string };
