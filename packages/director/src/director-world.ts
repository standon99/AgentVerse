import type { ActionDescription, IntentResult, Landmark, SimEvent, VillagerView } from '@agent-village/sim';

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
  /** A compact plain-text world summary. */
  digest(): string;
  /** Submits a plan in the sim's director-plan shape; one result per readable intent, in order. */
  submitDirectorPlan(plan: unknown): { readonly results: readonly IntentResult[]; readonly errors: readonly string[] };
  villagers(): readonly VillagerView[];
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
