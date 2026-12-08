import type { ActionDescription, FeatureView, IntentResult, Landmark, PlaceableDescription, PlacementResult, SimEvent, VillagerView } from '@agentverse/sim';

/**
 * Exactly what the director needs from the world. The sim's `World` satisfies it as it is
 * (checked in director-world.test.ts), so the app passes its world straight in.
 *
 * The director never changes the world except through `submitDirectorPlan`, which validates every
 * intent against the live world: protected tiles, busy villagers and the user > director >
 * autonomy priority are the sim's rules, and the director only learns from their rejections.
 */
export interface DirectorWorld {
  /** The action catalogue and the reply schema over what exists right now. */
  describeActions(): ActionDescription;
  /** The things that can be placed (stock, and the user's custom kinds, capped) and a placement schema. */
  describePlaceables(): PlaceableDescription;
  /** A compact plain-text world summary. */
  digest(): string;
  /**
   * Submits a plan in the sim's director-plan shape: one result per readable intent and per
   * readable placement, in order. Placements are made first, so the sites exist for the intents.
   */
  submitDirectorPlan(plan: unknown): { readonly results: readonly IntentResult[]; readonly placements: readonly PlacementResult[]; readonly errors: readonly string[] };
  villagers(): readonly VillagerView[];
  sites(): readonly FeatureView[];
  landmarks(): readonly Landmark[];
  /** Subscribes to simulation events; returns an unsubscribe function. */
  on(listener: (event: SimEvent) => void): () => void;
}

/**
 * Villagers the director may assign now: not doing real work for the user, and either idle or on
 * scripted life (the sim lets director intents replace autonomy's, never the user's).
 */
export function freeVillagers(world: Pick<DirectorWorld, 'villagers'>): VillagerView[] {
  return world.villagers().filter((v) => v.busy === null && (v.task === null || v.task.source === 'autonomy'));
}
