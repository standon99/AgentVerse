import { World } from '@agent-village/sim';
import { buildPlanSchema } from '../plan.js';
import { buildPrompt } from '../prompt/prompt-builder.js';
import type { PlanRequest } from './director-model.js';

/** A real request over a small generated world, shared by the model tests. Test-only. */
export function sampleRequest(): { request: PlanRequest; villager: string; world: World } {
  const world = World.generate({ seed: 3, villagerCount: 3 });
  const description = world.describeActions();
  const placeables = world.describePlaceables();
  const prompt = buildPrompt({
    description,
    placeables,
    theme: 'a quiet medieval village',
    instructions: [{ id: 'i1', text: 'chop trees in forest_2', progress: {} }],
    lastOutcomes: [],
    lastPlacements: [],
    since: [],
    digest: world.digest(),
  });
  const request: PlanRequest = {
    system: prompt.system,
    context: prompt.context,
    schema: buildPlanSchema(description.intentSchema, placeables.placementSchema),
    situation: { theme: '', instructions: [], villagers: world.villagers(), landmarks: [], lastOutcomes: [], lastPlacements: [], placeables: [] },
  };
  return { request, villager: world.villagers()[0]?.id ?? '', world };
}
