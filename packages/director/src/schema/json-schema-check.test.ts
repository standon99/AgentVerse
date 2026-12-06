import { describe, expect, it } from 'vitest';
import { World } from '@agent-village/sim';
import { buildPlanSchema } from '../plan.js';
import { checkJsonSchema, portableSchema } from './json-schema-check.js';

const world = World.generate({ seed: 3, villagerCount: 4 });
const schema = buildPlanSchema(world.describeActions().intentSchema, world.describePlaceables().placementSchema);
const [mia] = world.villagers();
const villager = mia?.id ?? '';

describe('checkJsonSchema against the plan schema', () => {
  it('accepts a well-formed plan with every target form', () => {
    const plan = {
      intents: [
        { villager, action: 'chop_tree', target: { landmark: 'forest_2' } },
        { villager, action: 'wander', target: { x: 3, y: 4 } },
        { villager, action: 'rest' },
      ],
      placements: [
        { place: 'hut', near: villager },
        { place: 'road', from: villager, to: villager },
        { place: 'well', at: { x: 3, y: 4 } },
      ],
      note: 'ok',
      completed: [],
    };
    expect(checkJsonSchema(plan, schema)).toEqual([]);
  });

  it('names what is wrong: unknown ids, extra keys, out-of-range tiles, missing fields, too many intents', () => {
    const problems = checkJsonSchema(
      {
        intents: [
          { villager: 'ghost', action: 'chop_tree' },
          { villager, action: 'teleport' },
          { villager, action: 'wander', target: { x: 999, y: 0 } },
          { villager, action: 'wander', extra: 1 },
          { villager, action: 'wander' },
        ],
        completed: [],
      },
      schema,
    );
    const text = problems.join('\n');
    expect(text).toContain('$.intents[0].villager: "ghost" is not one of');
    expect(text).toContain('$.intents[1].action: "teleport"');
    expect(text).toContain('$.intents[2].target: matches none');
    expect(text).toContain('unexpected property "extra"');
    expect(text).toContain('missing "note"');
    expect(text).toContain('has 5 items, at most 4');
  });
});

describe('portableSchema', () => {
  it('drops the keywords structured outputs do not support and keeps enums and anyOf', () => {
    const portable = JSON.stringify(portableSchema(schema));
    for (const k of ['"$schema"', '"minimum"', '"maximum"', '"maxItems"', '"pattern"']) expect(portable).not.toContain(k);
    expect(portable).toContain('"anyOf"');
    expect(portable).toContain('"build_dam"');
    expect(portable).toContain('"additionalProperties":false');
    // The original is untouched; replies are still checked against it in full.
    expect(JSON.stringify(schema)).toContain('"maxItems"');
  });
});
