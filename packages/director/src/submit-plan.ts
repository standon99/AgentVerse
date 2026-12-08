import type { DirectorWorld } from './director-world.js';
import type { IntentOutcome, PlacementOutcome } from './model/director-model.js';
import { describeIntent, describePlacement, type DirectorPlan, type PlanIntent, type PlanPlacement } from './plan.js';

/**
 * A refused intent is not sent again unchanged for this long, unless something that could change
 * the answer happens first: the villager finishes or loses a task, gets busy or free, or the user
 * edits the map or its protection.
 */
const REFUSAL_MEMORY_MS = 3 * 60_000;

/** Refusals to remember when the model repeats an intent or placement. */
export type Refusals = Map<string, { message: string; villager: string; at: number }>;

/** Filters unchanged refusals, submits work to the world and records its results. */
export function submitPlan(
  world: DirectorWorld,
  refused: Refusals,
  plan: DirectorPlan,
  at: number,
  trackTask: (villager: string, action: string) => void,
): { outcomes: IntentOutcome[]; placementOutcomes: PlacementOutcome[] } {
  for (const [key, r] of refused) if (at - r.at >= REFUSAL_MEMORY_MS) refused.delete(key);
  const outcomes: IntentOutcome[] = [];
  const toSend: PlanIntent[] = [];
  for (const intent of plan.intents) {
    const earlier = refused.get(describeIntent(intent));
    if (earlier !== undefined) outcomes.push({ intent, status: 'repeat', message: `refused last time: ${earlier.message}` });
    else toSend.push(intent);
  }
  const placementOutcomes: PlacementOutcome[] = [];
  const placeNow: PlanPlacement[] = [];
  for (const placement of plan.placements) {
    const earlier = refused.get(describePlacement(placement));
    if (earlier !== undefined) placementOutcomes.push({ placement, status: 'repeat', message: `refused last time: ${earlier.message}` });
    else placeNow.push(placement);
  }
  const sent = toSend.length === 0 && placeNow.length === 0 ? { results: [], placements: [], errors: [] } : world.submitDirectorPlan({ intents: toSend, placements: placeNow });
  placeNow.forEach((placement, i) => {
    const r = sent.placements[i];
    if (r === undefined) placementOutcomes.push({ placement, status: 'rejected', code: 'unreadable', message: sent.errors.join('; ') || 'the world could not read this placement' });
    else if (r.accepted) placementOutcomes.push({ placement, status: 'accepted', message: [r.summary, ...r.advice].join(' ') });
    else {
      refused.set(describePlacement(placement), { message: r.reason, villager: '', at });
      placementOutcomes.push({ placement, status: 'rejected', code: r.code, message: r.reason });
    }
  });
  toSend.forEach((intent, i) => {
    const r = sent.results[i];
    if (r === undefined) {
      outcomes.push({ intent, status: 'rejected', code: 'unreadable', message: sent.errors.join('; ') || 'the world could not read this intent' });
    } else if (r.accepted) {
      trackTask(r.villagerId, r.actionId);
      outcomes.push({ intent, status: 'accepted', message: r.summary });
    } else {
      refused.set(describeIntent(intent), { message: r.reason, villager: intent.villager, at });
      outcomes.push({ intent, status: 'rejected', code: r.code, message: r.reason });
    }
  });
  return { outcomes, placementOutcomes };
}
