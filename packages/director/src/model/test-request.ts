import { World } from '@agent-village/sim';
import { buildPlanSchema } from '../plan.js';
import { buildPrompt } from '../prompt/prompt-builder.js';
import type { PlanRequest } from './director-model.js';

/** A real request over a small generated world, shared by the model tests. Test-only. */
export function sampleRequest(): { request: PlanRequest; villager: string; world: World } {
  const world = World.generate({ seed: 3, villagerCount: 3 });
  const description = world.describeActions();
  const prompt = buildPrompt({ description, theme: 'a quiet medieval village', instructions: [{ id: 'i1', text: 'chop trees in forest_2', progress: {} }], lastOutcomes: [], since: [], digest: world.digest() });
  const request: PlanRequest = {
    system: prompt.system,
    context: prompt.context,
    schema: buildPlanSchema(description.intentSchema),
    situation: { theme: '', instructions: [], villagers: world.villagers(), landmarks: [], lastOutcomes: [] },
  };
  return { request, villager: world.villagers()[0]?.id ?? '', world };
}
