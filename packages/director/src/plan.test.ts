import { describe, expect, it } from 'vitest';
import { World } from '@agent-village/sim';
import { buildPlanSchema, describeIntent, MAX_NOTE_LENGTH, readPlanReply } from './plan.js';

const world = World.generate({ seed: 3, villagerCount: 3 });
const schema = buildPlanSchema(world.describeActions().intentSchema, world.describePlaceables().placementSchema);
const villager = world.villagers()[0]?.id ?? '';

describe('buildPlanSchema', () => {
  it('wraps the sim intent list and placement list with a required note and completed list, all closed', () => {
    expect(schema['required']).toEqual(['intents', 'placements', 'note', 'completed']);
    expect((schema['properties'] as Record<string, { items?: unknown; maxItems?: number }>)['placements']).toMatchObject({ maxItems: 3, items: world.describePlaceables().placementSchema });
    expect(schema['additionalProperties']).toBe(false);
    const props = schema['properties'] as Record<string, unknown>;
    expect(props['intents']).toEqual((world.describeActions().intentSchema['properties'] as Record<string, unknown>)['intents']);
  });
});

describe('readPlanReply', () => {
  const good = { intents: [{ villager, action: 'fish', target: { landmark: 'lake_1' } }], placements: [], note: 'Fishing.', completed: ['i1'] };

  it('reads plain JSON, a fenced block, and a reply after a <think> block', () => {
    for (const text of [JSON.stringify(good), '```json\n' + JSON.stringify(good) + '\n```', `<think>hmm</think>\n${JSON.stringify(good)}`]) {
      expect(readPlanReply(text, schema)).toEqual({ ok: true, plan: good });
    }
  });

  it('rejects non-JSON and schema violations with readable problems', () => {
    expect(readPlanReply('Sure! Here is the plan', schema)).toEqual({ ok: false, problems: ['the reply is not valid JSON'] });
    const bad = readPlanReply(JSON.stringify({ intents: [{ villager: 'nobody', action: 'fish' }], placements: [], note: '', completed: [] }), schema);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems[0]).toContain('"nobody" is not one of');
  });

  it('trims an over-long note instead of failing the plan', () => {
    const r = readPlanReply(JSON.stringify({ ...good, note: 'x'.repeat(500) }), schema);
    expect(r.ok && r.plan.note.length).toBe(MAX_NOTE_LENGTH);
  });
});

describe('describeIntent', () => {
  it('is compact and distinguishes targets', () => {
    expect(describeIntent({ villager: 'mia', action: 'chop_tree', target: { landmark: 'forest_2' } })).toBe('mia chop_tree @forest_2');
    expect(describeIntent({ villager: 'mia', action: 'wander', target: { x: 1, y: 2 } })).toBe('mia wander @1,2');
    expect(describeIntent({ villager: 'mia', action: 'rest' })).toBe('mia rest');
  });
});
